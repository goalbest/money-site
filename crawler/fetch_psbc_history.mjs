// crawler/fetch_psbc_history.mjs
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ── 命令行参数：--full 强制全量 ──
const FORCE_FULL = process.argv.includes('--full') || process.env.FULL === '1';

// ── 读取环境变量 ──
const fileVars = {};
for (const f of ['.env.local', '.env', '.dev.vars']) {
  for (const fp of [resolve(__dirname, '..', f), resolve(process.cwd(), f)]) {
    if (!existsSync(fp)) continue;
    const content = readFileSync(fp, 'utf8').replace(/^\uFEFF/, '');
    for (const line of content.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([^#=\s]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const k = m[1].trim();
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (!fileVars[k]) fileVars[k] = v;
    }
    break;
  }
}

const getVar = (...names) => {
  for (const n of names) {
    if (process.env[n]?.trim()) return process.env[n].trim();
    if (fileVars[n]?.trim()) return fileVars[n].trim();
  }
  return '';
};

const SUPABASE_URL = getVar('NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL');

const keyCandidates = [
  ['SUPABASE_SERVICE_KEY', getVar('SUPABASE_SERVICE_KEY')],
  ['SUPABASE_SERVICE_ROLE_KEY', getVar('SUPABASE_SERVICE_ROLE_KEY')],
  ['NEXT_PUBLIC_SUPABASE_ANON_KEY', getVar('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY')],
].filter(([name, val]) => val && val.length >= 20 && !/your|placeholder|xxx|changeme/i.test(val));

if (!SUPABASE_URL || keyCandidates.length === 0) {
  console.error('❌ 未找到有效 SUPABASE_URL 或密钥');
  process.exit(1);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── 自动测试有效密钥 ──
let supabase = null;
let usedKeyName = '';
let isServiceKey = false;

for (const [name, key] of keyCandidates) {
  const client = createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
  const { error } = await client.from('products').select('id').limit(1);
  if (!error) {
    supabase = client;
    usedKeyName = name;
    isServiceKey = /SERVICE/i.test(name);
    break;
  }
  console.log(`⚠️ ${name} 无效: ${error.message}`);
}

if (!supabase) {
  console.error('❌ 所有候选密钥都无效');
  process.exit(1);
}
console.log(`✅ 使用密钥: ${usedKeyName}${isServiceKey ? '' : '（本地只读密钥，写入可能受限，线上 Actions 用 SERVICE_KEY）'}`);
if (FORCE_FULL) console.log('⚡ 已开启强制全量模式 (--full / FULL=1)');
console.log('');

// ── 从页面文本解析历史净值 ──
function parseNavFromText(text) {
  const rows = [];
  const seen = new Set();
  const re = /(20\d{2}-\d{2}-\d{2})\s+([0-9]+\.[0-9]{2,6})(?:\s+([0-9]+\.[0-9]{2,6}))?/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const navDate = m[1];
    const unitNav = parseFloat(m[3] || m[2]);
    const accumNav = m[3] ? parseFloat(m[2]) : null;

    if (!Number.isFinite(unitNav) || unitNav <= 0) continue;
    if (seen.has(navDate)) continue;
    seen.add(navDate);

    rows.push({
      nav_date: navDate,
      unit_nav: unitNav,
      accum_nav: accumNav && Number.isFinite(accumNav) ? accumNav : null,
    });
  }
  return rows;
}

// ── 尝试点击加载更多 / 下一页 ──
async function clickLoadMore(page) {
  const patterns = [
    /加载更多/,
    /点击加载/,
    /查看更多/,
    /^下一页$/,
    /下一页/,
  ];

  // 常见按钮、div、span、a
  const candidates = page.locator('button, div, span, a');
  const count = await candidates.count();

  // 只在页面上找可见且文本精确匹配的，避免误点
  for (let i = 0; i < count; i++) {
    const el = candidates.nth(i);
    const visible = await el.isVisible().catch(() => false);
    if (!visible) continue;

    const text = (await el.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    if (!text || text.length > 20) continue;

    if (patterns.some(re => re.test(text))) {
      await el.click().catch(() => {});
      return true;
    }
  }
  return false;
}

// ── 抓取单个产品历史净值 ──
async function fetchProductHistory(context, bankCode, needFullFetch) {
  const page = await context.newPage();
  try {
    const historyUrl = `https://wap.psbc.com/wxbank/h5/weChatShare/#/history-products?earningsType=3&productId=${encodeURIComponent(bankCode)}`;
    await page.goto(historyUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });

    await page.waitForFunction(
      () => /20\d{2}-\d{2}-\d{2}/.test(document.body.innerText),
      { timeout: 20000 }
    ).catch(() => {});
    await sleep(1500);

    let text = await page.evaluate(() => document.body.innerText);

    // 直接进历史页没数据，就回退到详情页点击“查看历史净值”
    if (!/20\d{2}-\d{2}-\d{2}/.test(text)) {
      const detailUrl = `https://wap.psbc.com/wxbank/h5/weChatShare/#/?pageId=1040&productId=${encodeURIComponent(bankCode)}&managerNo=&entranceInfo=&urlTypeNo=3`;
      await page.goto(detailUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await sleep(2500);

      const btn = page.locator('text=查看历史净值');
      if (await btn.count() > 0) {
        await btn.first().click().catch(() => {});
        await sleep(2500);
      }

      await page.waitForFunction(
        () => /20\d{2}-\d{2}-\d{2}/.test(document.body.innerText),
        { timeout: 15000 }
      ).catch(() => {});
    }

    const allMap = new Map(); // nav_date -> row
    let noGrowthTimes = 0;
    const maxSteps = needFullFetch ? 100 : 1; // 增量模式只看第一页

    for (let step = 0; step < maxSteps; step++) {
      const currentText = await page.evaluate(() => document.body.innerText);
      const rows = parseNavFromText(currentText);
      const beforeSize = allMap.size;

      for (const r of rows) {
        allMap.set(r.nav_date, r);
      }

      if (!needFullFetch) break; // 增量模式：第一页拿到即可

      // 全量模式：尝试滚动 + 点击加载更多
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.mouse.wheel(0, 2000).catch(() => {});
      await sleep(1000);

      let clicked = await clickLoadMore(page);
      if (clicked) await sleep(1500);

      // 再滚动一次确保触发懒加载
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(800);

      const afterText = await page.evaluate(() => document.body.innerText);
      const afterRows = parseNavFromText(afterText);
      for (const r of afterRows) {
        allMap.set(r.nav_date, r);
      }

      if (allMap.size === beforeSize && !clicked) {
        noGrowthTimes++;
        if (noGrowthTimes >= 2) break;
      } else {
        noGrowthTimes = 0;
      }
    }

    const rows = [...allMap.values()].sort((a, b) => b.nav_date.localeCompare(a.nav_date));
    return rows;
  } finally {
    await page.close();
  }
}

async function main() {
  console.log('═══════════════════════════════');
  console.log('邮储/中邮净值更新（全量+增量版）');
  console.log('═══════════════════════════════\n');

  const { data: products, error } = await supabase
    .from('products')
    .select('id, name, bank, bank_code, nav_date, unit_nav')
    .eq('bank', '中邮理财')
    .not('bank_code', 'is', null)
    .order('id');

  if (error) {
    console.error('❌ 读取 products 失败:', error.message);
    process.exit(1);
  }

  console.log(`读到中邮理财产品 ${products.length} 个\n`);
  if (products.length === 0) {
    console.error('❌ 没有可更新的中邮理财产品');
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  let updatedProducts = 0;
  let writtenRows = 0;
  let failedCount = 0;

  for (const p of products) {
    console.log(`→ [${p.id}] ${p.name} (${p.bank_code})`);

    try {
      // 查该产品当前 nav_history 条数
      const { count: navCount, error: countErr } = await supabase
        .from('nav_history')
        .select('*', { count: 'exact', head: true })
        .eq('product_id', p.id);

      if (countErr) {
        console.log(`   ⚠️ 查询历史条数失败: ${countErr.message}`);
      }

      const existingCount = navCount || 0;
      // 少于30条说明没抓过完整第一页或新产品，需要全量；否则增量
      const needFullFetch = FORCE_FULL || existingCount < 30;

      if (needFullFetch) {
        console.log(`   模式: 全量（当前历史 ${existingCount} 条）`);
      } else {
        console.log(`   模式: 增量（当前历史 ${existingCount} 条，仅抓第1页）`);
      }

      const rows = await fetchProductHistory(context, p.bank_code, needFullFetch);

      if (rows.length === 0) {
        console.log('   ⚠️ 未抓到历史净值');
        failedCount++;
        continue;
      }

      const latest = rows[0];

      // 写入 nav_history
      const navRows = rows.map(r => ({
        product_id: p.id,
        nav_date: r.nav_date,
        unit_nav: r.unit_nav,
        accum_nav: r.accum_nav,
      }));

      let okRows = 0;
      for (let i = 0; i < navRows.length; i += 30) {
        const batch = navRows.slice(i, i + 30);
        const { error: upErr } = await supabase
          .from('nav_history')
          .upsert(batch, { onConflict: 'product_id,nav_date' });

        if (upErr) {
          console.log(`   ⚠️ nav_history 写入失败: ${upErr.message}`);
        } else {
          okRows += batch.length;
        }
      }
      writtenRows += okRows;

      // 更新 products 最新净值（防止日期回退）
      const oldDate = p.nav_date || '1970-01-01';
      if (latest.nav_date >= oldDate) {
        const { error: pErr } = await supabase
          .from('products')
          .update({
            unit_nav: latest.unit_nav,
            nav_date: latest.nav_date,
          })
          .eq('id', p.id);

        if (pErr) {
          console.log(`   ⚠️ products 更新失败: ${pErr.message}`);
          failedCount++;
        } else {
          updatedProducts++;
          console.log(`   ✅ 最新: ${latest.unit_nav} @ ${latest.nav_date}（本次抓到 ${rows.length} 条，写入 ${okRows} 条）`);
        }
      } else {
        console.log(`   ℹ️ 页面最新 ${latest.nav_date} 旧于数据库 ${oldDate}，未覆盖 products`);
      }
    } catch (e) {
      console.log(`   ❌ 失败: ${e.message}`);
      failedCount++;
    }

    await sleep(800);
  }

  await browser.close();

  console.log('\n═══════════════════════════════');
  console.log(
    `🎉 完成: 更新产品 ${updatedProducts}/${products.length}，写入 nav_history ${writtenRows} 条，失败 ${failedCount}`
  );
  console.log('═══════════════════════════════');

  if (updatedProducts === 0) process.exitCode = 1;
}

main().catch(err => {
  console.error('❌ 脚本异常:', err);
  process.exit(1);
});