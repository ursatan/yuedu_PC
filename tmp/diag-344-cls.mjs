// 直接测 normalizeCssBody 语义（复制自 css.ts:330-337 的正则）
function normalizeCssBody(body) {
  return body
    .replace(/:matches\(/gi, ':is(')
    .replace(/(^|[\s>+,(\[])class\.([\w\-]+(?:\s+[\w\-]+)*)/g, (_m, p, names) =>
      p + names.split(/\s+/).map((c) => '.' + c).join(''))
    .replace(/(^|[\s>+,(\[])id\.([\w-]+)/g, '$1#$2')
    .replace(/(^|[\s>+,(\[])tag\.([\w-]+)/g, '$1$2');
}
const cases = ['class.kzpost-data', '.bt_img ul li', 'class.a class.b', 'div class.x', 'class.kzpost-data@text'];
for (const c of cases) console.log(JSON.stringify(c), '=>', JSON.stringify(normalizeCssBody(c)));
