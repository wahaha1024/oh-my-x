// Oh My X 调试用测试代码（不改插件本身）
// 用途：验证 v0.9.1 的图片 85% 规则在真实 X 页面上的效果。
// 用法：面板 → 设置 → 自定义 JS → 打开启用，远程 JS 地址填本文件地址，刷新 X。
// 通过验证后再把规则合进插件正式更新；调试期间只改这个文件，不用更新插件。
(function () {
  var css = [
    'div:has(> [data-testid="tweetPhoto"]) {',
    '  width: 85% !important;',
    '  max-width: 100% !important;',
    '  margin-left: auto !important;',
    '  margin-right: auto !important;',
    '}'
  ].join('\n');
  var old = document.getElementById('omx-test-image');
  if (old) old.remove();
  var s = document.createElement('style');
  s.id = 'omx-test-image';
  s.textContent = css;
  (document.head || document.documentElement).appendChild(s);
  console.log('[omx-test] image 85% rule applied');
})();
