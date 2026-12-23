/* THE OUTSIDE CHECK behind findable.live/status/. Runs on GitHub's computers (GitHub Actions), not on the Internet Computer or Cloudflare,
   so it can still see and record our outages. No keys, no packages, public pages only.
   Each run asks both addresses for the home page and writes what happened to history.json. Rules:
   - "up" means the real Findable home page came back. An error, a redirect or somebody else's page is "down".
   - An address is only "down" after three tries, 20 seconds apart.
   - If this computer cannot reach other well-known sites either, the result is "unknown", never "down" and never "up".
   - A long stretch with no checks is written down as a gap. Nothing is ever filled in afterwards. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TARGETS = [
  { id: 'site', name: 'findable.live', url: 'https://findable.live/' },
  { id: 'direct', name: 'The direct address', url: 'https://mqwpg-yiaaa-aaaai-ra6ba-cai.icp.net/' },
];
const CONTROLS = ['https://www.google.com/generate_204', 'https://www.wikipedia.org/'];
export const EVERY_MINUTES = 15;
/** Longer than this with no check is a gap. The page uses the same limit to stop saying "up". */
export const GAP_MINUTES = 90;
const MARK = 'property="og:site_name" content="Findable"';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const minutes = (a, b) => (Date.parse(b) - Date.parse(a)) / 60000;

/** One look at one address: null when the real page came back, or the reason in plain English. */
export async function look(url, get = fetch) {
  try {
    const r = await get(url, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'cache-control': 'no-cache', 'user-agent': 'status-check' } });
    if (r.status !== 200) return `It answered with error code ${r.status}`;
    return (await r.text()).includes(MARK) ? null : 'It answered, but not with our page';
  } catch (e) {
    return e?.name === 'TimeoutError' ? 'No answer within 20 seconds' : 'It could not be reached';
  }
}

export async function checkAll({ get = fetch, pause = 20000 } = {}) {
  const results = await Promise.all(TARGETS.map(async (t) => {
    let why = null;
    for (let i = 0; i < 3; i++) { if (i) await wait(pause); why = await look(t.url, get); if (!why) return [t.id, { state: 'up' }]; }
    return [t.id, { state: 'down', why }];
  }));
  if (results.some(([, r]) => r.state === 'down')) {
    const online = await Promise.all(CONTROLS.map((u) => get(u, { signal: AbortSignal.timeout(20000) }).then((r) => r.ok, () => false)));
    if (!online.some(Boolean)) return Object.fromEntries(results.map(([id, r]) => [id, r.state === 'up' ? r : { state: 'unknown' }]));
  }
  return Object.fromEntries(results);
}

/** The history with one more check in it. Pure: the test runs this. */
export function record(old, at, result) {
  const h = old ? structuredClone(old) : { v: 1, first: at, last: null, days: [], outages: [], gaps: [] };
  if (h.last && minutes(h.last.at, at) > GAP_MINUTES) h.gaps.push({ from: h.last.at, to: at });
  let d = h.days.find((x) => x.day === day(at));
  if (!d) h.days.push(d = { day: day(at), checks: 0, down: { site: 0, direct: 0 }, unknown: { site: 0, direct: 0 } });
  d.checks++;
  for (const { id } of TARGETS) {
    const r = result[id], open = h.outages.find((o) => o.where === id && !o.to);
    if (r.state !== 'up') d[r.state][id]++;
    if (r.state === 'down' && !open) h.outages.push({ where: id, from: at, to: null, why: r.why });
    if (r.state === 'up' && open) open.to = at;
  }
  h.last = { at, ...result };
  return h;
}

export function readme(h) {
  const uk = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const say = { up: 'up', down: '**down**', unknown: 'not known (our checker had no connection)' };
  const outages = [...h.outages].reverse().map((o) => `| ${TARGETS.find((t) => t.id === o.where).name} | ${uk(o.from)} | ${o.to ? uk(o.to) : 'still down at the last check'} | ${o.why} |`);
  const gaps = [...h.gaps].reverse().slice(0, 50).map((g) => `| ${uk(g.from)} | ${uk(g.to)} |`);
  return `# Is Findable up?

**Last checked: ${uk(h.last.at)} (UK time).** If that was more than ${GAP_MINUTES} minutes ago, checks have been missed and we don't know how things are now.

| Address | At the last check |
|---|---|
${TARGETS.map((t) => `| ${t.name}: ${t.url} | ${say[h.last[t.id].state]} |`).join('\n')}

GitHub's computers check both addresses, planned for every ${EVERY_MINUTES} minutes. Checking started on ${uk(h.first)}. Every check is saved here as its own dated entry. The same record is shown at https://findable.live/status/

## Outages we recorded

${outages.length ? `| Address | First failed check | Working again | What we saw |\n|---|---|---|---|\n${outages.join('\n')}` : 'None since checking started.'}

## Times with no checks

${gaps.length ? `We don't know if the site was up during these.\n\n| Last check before | Next check |\n|---|---|\n${gaps.join('\n')}` : `No gap longer than ${GAP_MINUTES} minutes since checking started.`}
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  /* A damaged history file stops the run: it must never be quietly replaced by a fresh, clean-looking one. */
  const old = existsSync('history.json') ? JSON.parse(readFileSync('history.json', 'utf8')) : null;
  const result = await checkAll();
  const next = record(old, new Date().toISOString(), result);
  writeFileSync('history.json', `${JSON.stringify(next, null, 1)}\n`);
  writeFileSync('README.md', readme(next));
  console.log(next.last);
}
