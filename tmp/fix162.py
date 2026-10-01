import io

p = 'scripts/probe-162-cm-editor.mjs'
raw = open(p, 'r', encoding='utf-8', newline='').read()
marker = '  /* ---------- D. \u2605 \u5149\u6807 / \u6eda\u52a8\u4f4d\u7f6e\u8de8 tab \u4fdd\u7559 ---------- */'
# 只有**旧的**那个块用的是这段精确文本（新插入的那段在「保留」后面还有「（**必须最先做**）」）
i2 = raw.find(marker)
assert i2 > 0, 'old D block not found'
tail = raw.find('\n  finish();', i2)
assert tail > i2, 'finish() not found'

newA = '''  /* ---------- A. \u2605 \u51b3\u5b9a\u6027\uff1aJSON tab \u7528\u7684\u771f\u7684\u662f JSON \u8bed\u8a00\uff08**\u653e\u6700\u540e** \u2014\u2014 \u5b83\u4f1a\u6545\u610f\u628a JSON \u6539\u574f\uff0c
       \u800c `switchTab()` \u5728 JSON \u6709\u8bed\u6cd5\u9519\u65f6**\u4e0d\u5141\u8bb8\u5207\u8d70** \u21d2 \u5148\u505a\u8fd9\u4e2a\uff0c\u540e\u9762\u5168\u505a\u4e0d\u4e86\uff09 ---------- */
  console.log('\\n===== A. JSON tab \u7684\u8bed\u8a00\u6a21\u5f0f\uff08\u51b3\u5b9a\u6027\uff09=====');
  const backToJson = await clickTab('JSON \u6e90\u7801');
  check(backToJson === 'ok', `\u5207\u56de JSON tab\uff08${backToJson}\uff09`);
  await sleep(1200);
  const t1 = await typeInto(JSON_SEL, '{a: 1}');
  check(t1 === 'ok', `\u5f80 JSON \u7f16\u8f91\u5668\u8f93\u5165 \\`{a: 1}\\`\uff08${t1}\uff09`);
  await sleep(1400);
  const jsonLint = await lintState(JSON_SEL);
  console.log(`  JSON \u4fa7 lint = ${JSON.stringify(jsonLint)}`);
  check(
    !!jsonLint && jsonLint.ranges + jsonLint.markers > 0,
    '\u2605 \u952e\u6ca1\u52a0\u5f15\u53f7\u5728 **JSON** \u91cc\u975e\u6cd5 \u21d2 \u5fc5\u987b\u62a5\u51fa\u6765\uff08\u8fd9\u6761\u540c\u65f6\u8bc1\u660e\u300cJSON tab \u8d70\u7684\u771f\u662f JSON \u89e3\u6790\u5668\u300d\uff09',
  );
'''
# 保留原有的 finish() 及之后
open(p, 'w', encoding='utf-8', newline='').write(raw[:i2] + newA + raw[tail:])
print('replaced ok')
