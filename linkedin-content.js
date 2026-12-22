export const commentSelectors = {
  comment: 'article.comments-comment-entity, article.comments-comment-item, article[data-id^="urn:li:comment"], [componentkey^="CommentComponentReference_urn:li:comment:"]',
  commentName: '.comments-comment-meta__description-title, .comments-post-meta__name-text, .comments-comment-item__post-meta .hoverable-link-text, a[href*="/in/"] p > span > span[aria-hidden="true"]',
  commentText: '.comments-comment-item__main-content, .comments-comment-entity__content, .update-components-text, [data-testid="expandable-text-box"]',
};

// A permalink can also contain recommendations for other posts.
export function inPost(page, selector) {
  const id = new URL(page.url()).pathname.match(/\d{19}/)?.[0];
  if (!id) return selector;
  const other = ':is([data-urn^="urn:li:activity:"],[data-id*="(activity:"],[componentkey*="(activity:"])' +
    ':not([data-urn*="activity:' + id + '"],[data-id*="activity:' + id + '"],[componentkey*="activity:' + id + '"])';
  return ':is(' + selector + '):not(' + other + ',' + other + ' *)';
}

export async function extractComments(page, threaded = false) {
  return page.locator(inPost(page, commentSelectors.comment)).evaluateAll(readRows, {
    threaded, ...commentSelectors,
  });
}

// Playwright serializes this whole function into the page. Both readers use the same DOM pass.
export async function readRows(elements, s) {
  const postSelector = '[role="listitem"],article,[data-urn*="activity:"]';
  const selector = s.posts ? '[data-testid="expandable-text-box"],.update-components-text' : s.commentText;
  const rows = s.posts ? elements.map((a) => a.closest(postSelector)) : elements;
  const expander = 'button,[role="button"]';
  const isMore = (el) =>
    /^(?:…|\.{3})?\s*(?:see more|more|voir plus|afficher plus|بیشتر|مشاهده بیشتر|نمایش بیشتر)\s*(?:…|\.{3})?$/i.test(
      el.innerText.trim(),
    );
  const controls = new Set();
  for (const row of rows) {
    const body = row?.querySelector(selector);
    if (!body) continue;
    for (const button of body.querySelectorAll(expander)) {
      if (!button.closest('a,form') && isMore(button)) controls.add(button);
    }
  }
  for (const button of controls) button.click();
  // Wait once per batch for React to replace the collapsed text, including lazy content.
  if (controls.size) {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (![...controls].some((b) => b.isConnected && isMore(b))) break;
    }
  }

  function content(row) {
    const body = row.querySelector(selector);
    const links = [];
    let text = '';
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.data;
        return;
      }
      if (
        !(node instanceof HTMLElement) ||
        node.hidden ||
        node.matches('script,style,button,[role="button"],[aria-hidden="true"]')
      )
        return;
      if (node.tagName === 'BR') {
        text += '\n';
        return;
      }
      if (node.tagName === 'IMG') text += node.alt || '';
      const block = node.matches('div,p,li,blockquote');
      if (block && text && !text.endsWith('\n')) text += '\n';
      const start = text.length;
      for (const child of node.childNodes) visit(child);
      if (node.matches('a[href]') && text.length > start) {
        links.push({ start, end: text.length, href: node.href });
      }
      if (block && text && !text.endsWith('\n')) text += '\n';
    }
    if (body) visit(body);
    const offset = text.length - text.trimStart().length;
    text = text.trim();
    for (const link of links) {
      link.start = Math.max(0, link.start - offset);
      link.end = Math.min(text.length, link.end - offset);
    }
    return { text, links };
  }

  if (s.posts) {
    const results = [];
    for (const anchor of elements) {
      const row = anchor.closest(postSelector);
      const id = decodeURIComponent(anchor.pathname).match(/activity:(\d{19})/)?.[1];
      if (!id || !row || results.some((p) => p.id === id)) continue;
      const metric = (icon) => {
        const symbol =
          row.querySelector('svg[id^="' + icon + '"]') ||
          (icon === 'thumbs-up-' && row.querySelector('svg[id*="-consumption-feed-compact"]'));
        const control = symbol && symbol.closest('button,[role="button"]');
        if (!control) return null;
        const value = control.innerText
          .trim()
          .split('\n')[0]
          .replace(/[,\s\u202f]/g, '');
        return /^\d*$/.test(value) ? Number(value) : null;
      };
      const views = row.innerText.match(/([\d,.\u202f ]+)\s+impressions?\b/i)?.[1];
      results.push({
        id,
        url: 'https://www.linkedin.com/feed/update/urn:li:activity:' + id + '/',
        ...content(row),
        impressions: views ? Number(views.replace(/\D/g, '')) : null,
        reactions: metric('thumbs-up-'),
        total: metric('comment-'),
        reposts: metric('repost-'),
      });
    }
    return results;
  }

  const idOf = (el) => el?.getAttribute('data-id') || el?.getAttribute('componentkey') || '';
  const branches = new Map();
  function parentOf(el, avatar) {
    const explicit = el.getAttribute('data-parent-id') || el.getAttribute('data-parent-comment-id');
    if (explicit) return explicit;
    const enclosing = el.parentElement?.closest(s.comment);
    if (enclosing) return idOf(enclosing) || null;

    // LinkedIn also renders a flat thread with an indented profile link on each reply.
    const list =
      el.closest(
        '[componentkey*="pagedCommentsContainer"],[data-testid*="commentList"],.comments-comments-list',
      ) || el.parentElement;
    if (!branches.has(list)) branches.set(list, []);
    const stack = branches.get(list);
    let level = Number(el.getAttribute('aria-level')) || 1;
    if (!el.hasAttribute('aria-level') && el.hasAttribute('componentkey') && avatar) {
      const box = el.getBoundingClientRect();
      const link = avatar.getBoundingClientRect();
      const inset = getComputedStyle(el).direction === 'rtl' ? box.right - link.right : link.left - box.left;
      // The current layout uses a 12px gutter and 40px per visible reply level.
      level = 1 + Math.max(0, Math.round((inset - 12) / 40));
    }
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    const parent = stack.at(-1)?.id || null;
    stack.push({ level, id: idOf(el) });
    return parent;
  }
  return elements.map((el) => {
    // Profile photos, actor labels and mentions are distinct links on reply rows.
    const actorLinks = [...el.querySelectorAll('a[href*="/in/"],a[href*="/company/"]')].filter(
      (link) => !link.closest(s.commentText) && link.closest(s.comment) === el,
    );
    const avatar = actorLinks[0];
    const m = avatar?.pathname.match(/^\/in\/([^/]+)/);
    const label = actorLinks.find((link) => link.innerText.trim());
    const nameEl = [...el.querySelectorAll(s.commentName)].find(
      (node) => !node.closest(s.commentText) && node.closest(s.comment) === el,
    );
    const rawName = nameEl?.innerText || label?.querySelector('p')?.innerText || label?.innerText || '';
    const name =
      rawName
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)[0] || '';
    return {
      id: idOf(el),
      ...(s.threaded ? { parentId: parentOf(el, avatar) } : {}),
      slug: m ? decodeURIComponent(m[1]) : null,
      name: name.replace(/\s*[•·].*$/, '').trim(),
      ...content(el),
    };
  });
}
