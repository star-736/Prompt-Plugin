import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = resolve(process.argv[2] || process.env.FUTURECONTEXT_LIVE_DIR || join(homedir(), 'Apps', 'futurecontext-live'));

if (!existsSync(join(root, 'dist', 'background', 'background.js'))) {
  console.error('dist/ 尚未构建，请先运行 npm run build。');
  process.exit(1);
}

mkdirSync(target, { recursive: true });
const entries = ['manifest.json', 'dist', 'icons', 'vendor', 'src/ui/popup/popup.html', 'src/ui/popup/popup.css', 'src/ui/deliver/deliver.html'];
for (const entry of ['dist', 'icons', 'vendor', 'src']) {
  rmSync(join(target, entry), { recursive: true, force: true });
}
for (const entry of entries) {
  const from = join(root, entry);
  const to = join(target, entry);
  cpSync(from, to, { recursive: true, force: true });
}

console.log(`已同步稳定运行文件到：${target}`);
console.log('请在日常浏览器的扩展页点击「重新加载」（首次使用请选择加载该目录）。');
