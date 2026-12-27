/**
 * 改写 README Markdown 中的相对图片与相对链接为 GitHub 绝对地址，避免网页内嵌显示裂图。
 * 自动跳过围栏代码块（``` 或 ~~~）和外链 / 锚点 / data URI。
 */
export function rewriteMarkdownRelativeUrls(
  markdown: string,
  owner: string,
  name: string,
  branch = 'main',
): string {
  const cleanBranch = (branch || 'main').split('/').map(encodeURIComponent).join('/');
  const rawBase = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${cleanBranch}/`;
  const blobBase = `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/blob/${cleanBranch}/`;

  const resolveUrl = (rawUrl: string, isImage: boolean): string => {
    let u = rawUrl.trim();
    // 去掉可选的 <...> 包裹
    if (u.startsWith('<') && u.endsWith('>')) u = u.slice(1, -1);
    const lower = u.toLowerCase();
    if (
      !u ||
      lower.startsWith('http://') ||
      lower.startsWith('https://') ||
      lower.startsWith('//') ||
      lower.startsWith('data:') ||
      lower.startsWith('mailto:') ||
      lower.startsWith('#') ||
      u.startsWith('${')
    ) {
      return rawUrl;
    }
    try {
      const base = isImage ? rawBase : u.startsWith('/') ? blobBase : blobBase;
      const target = u.startsWith('/') ? u.slice(1) : u;
      // 图片以 raw 根为基准，链接若以 / 开头也从仓库根解析
      const resolved = new URL(target, isImage ? rawBase : blobBase).href;
      return resolved || base;
    } catch {
      return rawUrl;
    }
  };

  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceMarker = '';

  const out = lines.map((line) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = marker;
      } else if (marker === fenceMarker) {
        inFence = false;
      }
      return line;
    }
    if (inFence) return line;

    // 先处理 HTML 标签中的 <img src="..."> 与 <a href="..."> 相对地址（GitHub README 头图常用 HTML）
    let replaced = line.replace(/<img\b([^>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi,
      (_m, before: string, dq: string | undefined, sq: string | undefined, bare: string | undefined, after: string) => {
        const rawSrc = dq ?? sq ?? bare ?? '';
        return `<img${before}src="${resolveUrl(rawSrc, true)}"${after}>`;
      });
    replaced = replaced.replace(/<a\b([^>]*?)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi,
      (_m, before: string, dq: string | undefined, sq: string | undefined, bare: string | undefined, after: string) => {
        const rawHref = dq ?? sq ?? bare ?? '';
        return `<a${before}href="${resolveUrl(rawHref, false)}"${after}>`;
      });

    // 再处理 Markdown 图片 ![alt](src "title")
    replaced = replaced.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, inside: string) => {
      const parts = splitUrlAndTitle(inside);
      if (!parts) return _m;
      return `![${alt}](${resolveUrl(parts.url, true)}${parts.title ? ' ' + parts.title : ''})`;
    });

    // 再处理普通链接 [text](href)，避免已处理的图片 (?!前面!)
    replaced = replaced.replace(/(^|[^!])\[([^\]]+)\]\(([^)]+)\)/g, (_m, prefix: string, text: string, inside: string) => {
      const parts = splitUrlAndTitle(inside);
      if (!parts) return _m;
      return `${prefix}[${text}](${resolveUrl(parts.url, false)}${parts.title ? ' ' + parts.title : ''})`;
    });

    return replaced;
  });

  return out.join('\n');
}

function splitUrlAndTitle(inside: string): { url: string; title: string } | null {
  const trimmed = inside.trim();
  if (!trimmed) return null;
  // 匹配 url 后跟可选 "title" / 'title'
  const m = /^(\S+)(?:\s+(["'].*["']))?$/.exec(trimmed);
  if (!m) return null;
  return { url: m[1], title: m[2] || '' };
}
