import { expect, it } from 'vitest';
import { cleanMailHtml, compareVersions, isPrerelease, normalizeVersion, renderMarkdown } from '../src/text.ts';
import { lag } from '../src/releases.ts';

it('understands common tag styles', () => {
  expect(['v1.2.3', 'release-1.4', 'app/v2.0.0-beta1', '1.0+12', 'nightly'].map(normalizeVersion)).toEqual(['1.2.3', '1.4', '2.0.0-beta1', '1.0+12', 'nightly']);
  const order = ['1.0-alpha2', '1.0-alpha10', '1.0-rc1', '1.0', '1.0.1', '1.2', '1.10', '2.0'];
  expect([...order].reverse().sort(compareVersions)).toEqual(order);
  for (const [a, b] of [['v1.2', '1.2.0'], ['1.4.0', '1.4.0-foss'], ['1.0+5', '1.0']]) expect(compareVersions(a!, b!)).toBe(0);
  expect(['1.0-beta', '2.0rc1', '1.0b2', 'v3.0.0-alpha.1'].every(isPrerelease)).toBe(true);
  expect(['1.0', 'v1.2-foss', 'arcade-1.0'].some(isPrerelease)).toBe(false);
});

it('calculates how far a store is behind', () => {
  const gh = [['v1.4', 400, 0], ['v1.5-beta1', 450, 1], ['v1.3', 300, 0], ['v1.2', 200, 0]].map(([version, published_at, prerelease]) => ({ version, published_at, prerelease })) as any;
  expect(lag(gh, '1.2')).toEqual({ behind: 2, since: 300 });
  expect(lag(gh, '1.4')).toEqual({ behind: 0, since: null });
  expect(lag(gh, 'latest')).toBeNull();
  expect(lag([{ version: 'v2-rc2', published_at: 5, prerelease: 1 }, { version: 'v2-rc1', published_at: 4, prerelease: 1 }], '2-rc1')).toEqual({ behind: 1, since: 5 });
});

it('removes dangerous HTML', () => {
  const out = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) <iframe src="https://e.org"></iframe><svg onload=a()></svg> **ok** <form action="/x"><input type=text></form>');
  expect(out).not.toMatch(/script|onerror|onload|iframe|svg|<form|type="text"/i);
  expect(out).toContain('<strong>ok</strong>');
});

it('does not load pictures from unknown hosts', () => {
  expect(renderMarkdown('![a](https://tracker.example/p.png)')).not.toMatch(/ src=/);
  expect(renderMarkdown('![a](https://github.com/user-attachments/assets/abc)')).toMatch(/ src="https:\/\/github/);
  const mail = cleanMailHtml('<p style="background:url(https://t.example/a)">Hi</p><img src="https://github.com/user-attachments/assets/x"><img src="http://t.example/b.gif"><style>p{}</style><link rel=stylesheet href="https://t.example">');
  expect(mail).not.toMatch(/ src=|style|link/);
  expect(mail).toContain('data-src=');
});
