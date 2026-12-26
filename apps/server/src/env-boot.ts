/**
 * R88 `P2-7`：环境变量校验的**唯一副作用入口**。
 *
 * 为什么单独一个文件：`app.ts` 在**模块顶层**就读 `PORT` / `YUEDU_DATA_DIR` 等，
 * 所以校验必须发生在 `./app` 被求值之前 —— 而 ESM 的 import 求值顺序就是书写顺序，
 * 因此 `index.ts` 只要把 `import './env-boot'` 写在第一行即可（见那里的注释）。
 */
import { checkStartupEnv } from './env-check';

checkStartupEnv();
