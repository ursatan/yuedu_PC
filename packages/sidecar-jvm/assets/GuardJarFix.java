/*
 * `#941` guard dex 产物后处理：修正接口静态/默认方法的常量池归属。
 *
 * dex2jar 对 `invoke-static` 指向**接口静态方法**（如 `Comparator.comparing`）时，
 * 会写出 `CONSTANT_Methodref(10)`；JVM 要求 `CONSTANT_InterfaceMethodref(11)`，
 * 运行期直接 `IncompatibleClassChangeError`（共和动漫 `AnimeAiGongHeGuo` 实测）。
 *
 * 这里用 ASM 重写 jar 里的每个 class：
 *   · INVOKESTATIC / INVOKESPECIAL 且 owner 是接口 ⇒ itf=true（tag 11）
 *   · INVOKEINTERFACE 强制 itf=true；INVOKEVIRTUAL 强制 itf=false
 *
 * owner 是否接口：先查 jar 内已定义类的 access，再对 JDK 类走 Class.forName 兜底；
 * 解析不了的（android/第三方桩）**不改**，避免把普通类静态方法误标成接口方法。
 *
 * 用法：java -cp <asm jars> GuardJarFix <in.jar> <out.jar>
 */
import java.io.*;
import java.util.*;
import java.util.zip.*;

import org.objectweb.asm.*;

public class GuardJarFix {
    public static void main(String[] args) throws Exception {
        if (args.length < 2) {
            System.err.println("用法：GuardJarFix <in.jar> <out.jar>");
            System.exit(2);
        }
        File in = new File(args[0]);
        File out = new File(args[1]);

        LinkedHashMap<String, byte[]> entries = new LinkedHashMap<String, byte[]>();
        HashMap<String, Integer> access = new HashMap<String, Integer>();
        try (ZipInputStream zi = new ZipInputStream(new FileInputStream(in))) {
            ZipEntry ze;
            while ((ze = zi.getNextEntry()) != null) {
                if (ze.isDirectory()) continue;
                byte[] data = readAll(zi);
                entries.put(ze.getName(), data);
                if (ze.getName().endsWith(".class")) {
                    try {
                        ClassReader cr = new ClassReader(data);
                        access.put(cr.getClassName(), cr.getAccess());
                    } catch (Throwable ignore) {
                        // 损坏/非标准 class：保留原样，交给运行期
                    }
                }
            }
        }

        int changed = 0;
        for (Map.Entry<String, byte[]> e : entries.entrySet()) {
            if (!e.getKey().endsWith(".class")) continue;
            try {
                Fixer fixer = new Fixer(access);
                ClassReader cr = new ClassReader(e.getValue());
                ClassWriter cw = new ClassWriter(0);
                cr.accept(fixer.wrap(cw), 0);
                if (fixer.changed > 0) {
                    e.setValue(cw.toByteArray());
                    changed += fixer.changed;
                }
            } catch (Throwable t) {
                System.err.println("[guard-jar-fix] 跳过 " + e.getKey() + "：" + t);
            }
        }

        try (ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(out))) {
            for (Map.Entry<String, byte[]> e : entries.entrySet()) {
                zo.putNextEntry(new ZipEntry(e.getKey()));
                zo.write(e.getValue());
                zo.closeEntry();
            }
        }
        System.out.println("flipped=" + changed);
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toByteArray();
    }

    static final class Fixer {
        private final Map<String, Integer> access;
        private final HashMap<String, Boolean> cache = new HashMap<String, Boolean>();
        int changed;

        Fixer(Map<String, Integer> access) {
            this.access = access;
        }

        private boolean isInterface(String owner) {
            Boolean hit = cache.get(owner);
            if (hit != null) return hit.booleanValue();
            Integer a = access.get(owner);
            boolean r;
            if (a != null) {
                r = (a.intValue() & Opcodes.ACC_INTERFACE) != 0;
            } else if (owner.startsWith("java/") || owner.startsWith("javax/")
                    || owner.startsWith("jdk/") || owner.startsWith("sun/")
                    || owner.startsWith("com/sun/")) {
                try {
                    r = Class.forName(owner.replace('/', '.'), false, ClassLoader.getSystemClassLoader()).isInterface();
                } catch (Throwable t) {
                    r = false;
                }
            } else {
                r = false;
            }
            cache.put(owner, Boolean.valueOf(r));
            return r;
        }

        ClassVisitor wrap(final ClassVisitor cv) {
            return new ClassVisitor(Opcodes.ASM9, cv) {
                @Override
                public MethodVisitor visitMethod(int access, String name, String desc, String sig, String[] ex) {
                    final MethodVisitor mv = super.visitMethod(access, name, desc, sig, ex);
                    return new MethodVisitor(Opcodes.ASM9, mv) {
                        @Override
                        public void visitMethodInsn(int opcode, String owner, String mname, String mdesc, boolean itf) {
                            boolean want = itf;
                            if (opcode == Opcodes.INVOKEINTERFACE) {
                                want = true;
                            } else if (opcode == Opcodes.INVOKESTATIC || opcode == Opcodes.INVOKESPECIAL) {
                                if (!itf && isInterface(owner)) want = true;
                            } else if (opcode == Opcodes.INVOKEVIRTUAL) {
                                if (itf) want = false;
                            }
                            if (want != itf) changed++;
                            super.visitMethodInsn(opcode, owner, mname, mdesc, want);
                        }
                    };
                }
            };
        }
    }
}
