import sanitizeHtml from 'sanitize-html';
import { marked } from 'marked';

const TAGS = ['p', 'br', 'hr', 'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'sub', 'sup', 'kbd', 'code', 'pre', 'samp', 'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'details', 'summary', 'div', 'span', 'dl', 'dt', 'dd', 'input'];

const TRUSTED_IMAGES = /^https:\/\/(github\.com\/(user-attachments|[^/]+\/[^/]+\/assets)\/|[a-z0-9-]+\.githubusercontent\.com\/|img\.shields\.io\/)/i;

/** Images from unknown hosts are parked in data-src until the reader asks for them. */
function clean(html: string, trustGithub: boolean) {
  return sanitizeHtml(html, {
    allowedTags: TAGS,
    allowedAttributes: { a: ['href', 'title', 'target', 'rel'], img: ['src', 'data-src', 'alt', 'title', 'width', 'height'], td: ['align', 'colspan', 'rowspan'], th: ['align', 'colspan', 'rowspan'], ol: ['start'], details: ['open'], input: ['type', 'checked', 'disabled'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' } }),
      input: () => ({ tagName: 'input', attribs: { type: 'checkbox', disabled: '' } }),
      img: (tagName, { src = '', alt = '', width, height }) => {
        const size = { ...(width && /^\d+$/.test(width) ? { width } : {}), ...(height && /^\d+$/.test(height) ? { height } : {}) };
        if (trustGithub && TRUSTED_IMAGES.test(src)) return { tagName, attribs: { src, alt, ...size } };
        return { tagName, attribs: { ...(/^https:\/\//i.test(src) ? { 'data-src': src } : {}), alt, ...size } };
      },
    },
    exclusiveFilter: (f) => f.tag === 'img' && !f.attribs.src && !f.attribs['data-src'],
  });
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderMarkdown(md: string) {
  try {
    return clean(marked.parse(md, { gfm: true, breaks: true, async: false }) as string, true);
  } catch {
    // Absurdly nested text breaks the parser. It is still readable as plain text.
    return `<pre>${escapeHtml(md)}</pre>`;
  }
}
export const cleanMailHtml = (html: string) => clean(html.slice(0, MAX_HTML), false);

/*
 * Everything below also runs on text from strangers. The patterns must not scan to the
 * end again and again ("<<<<<…"), because one long search would stop the whole server.
 */
const MAX_HTML = 2_000_000;

export function htmlToText(html: string) {
  const text = sanitizeHtml(html.slice(0, MAX_HTML).replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li|hr)[^<>]*>/gi, '$&\n'), { allowedTags: [], allowedAttributes: {}, nonTextTags: ['style', 'script', 'head', 'title'] });
  return text
    .replace(/&nbsp;|\u00a0/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function withoutComments(s: string, max: number) {
  let out = '';
  let at = 0;
  while (at < s.length && out.length < max) {
    const start = s.indexOf('<!--', at);
    if (start < 0) return out + s.slice(at, at + max);
    out += s.slice(at, Math.min(start, at + max));
    const end = s.indexOf('-->', start + 4);
    if (end < 0) break;
    at = end + 3;
  }
  return out;
}

export const excerpt = (s: string, n = 180) => {
  const t = withoutComments(s, 4000).slice(0, 4000).replace(/```[\s\S]*?```/g, ' ').replace(/!\[[^[\]]*]\([^()]*\)/g, '').replace(/<[^<>]+>/g, ' ').replace(/[#*_>`|]+/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
};

/** "release-v1.4.0+12" → "1.4.0+12". Tags without any number stay as they are. */
export function normalizeVersion(tag: string) {
  const m = /\d+(?:\.\d+)*(?:[-_.+~]?[0-9a-z]+)*/i.exec(tag.trim());
  return (m?.[0] ?? tag.trim()).toLowerCase();
}

export const isPrerelease = (v: string) => /(?:^|[^a-z])(alpha|beta|rc|dev|nightly|pre|preview|snapshot|canary)(?![a-z])|\d(a|b)\d/i.test(v);

/** Semver-like comparison that tolerates any number of parts. Build metadata is ignored. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const n = normalizeVersion(v).split('+')[0]!;
    const m = /^(\d+(?:\.\d+)*)(.*)$/.exec(n);
    return m ? { nums: m[1]!.split('.').map(Number), rest: m[2]!.replace(/^[-_.~]/, '') } : { nums: [], rest: n };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.rest === y.rest) return 0;
  const px = isPrerelease(x.rest);
  const py = isPrerelease(y.rest);
  if (px !== py) return px ? -1 : 1;
  if (!px) return 0; // "1.4.0" and "1.4.0-foss" are the same release
  return Math.sign(x.rest.localeCompare(y.rest, 'en', { numeric: true }));
}
