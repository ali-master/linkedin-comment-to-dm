'use strict';

// The browser preview and worker use the same matcher and template renderer.
const Rules = (() => {
  function norm(text) {
    return (text || '').toLowerCase().normalize('NFD').replace(/\p{M}|\u0640/gu, '')
      .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]+/g, ' ').trim();
  }

  function matcher(condition) {
    const list = [condition.keyword].flat().filter(Boolean).map(raw => {
      const key = norm(raw);
      const escaped = key.replace(/[.*+?^$|[\]{}()\\]/g, '\\$&');
      const re = condition.match === 'word' ? new RegExp('(^|[^\\p{L}\\p{N}])' + escaped + '($|[^\\p{L}\\p{N}])', 'u') : null;
      return { raw, key, re };
    });
    return text => {
      if (!list.length) return '';
      const bare = condition.match === 'exact' ? text.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim() : '';
      return list.find(k => k.re ? k.re.test(text) : condition.match === 'exact'
        ? k.key === text || k.key === bare : text.includes(k.key))?.raw;
    };
  }

  function fill(template, vars) {
    return template.replace(/\{(\w+)\}/g, (_, key) => Object.hasOwn(vars, key) ? vars[key] : '');
  }

  function compile(post, messages = {}) {
    const gate = matcher(post);
    const rules = (post.rules || []).map(matcher);
    return (comment, newlyConnected = false) => {
      const text = norm(comment.text);
      let keyword = gate(text);
      if (keyword === undefined) return null;
      let branch = -1;
      for (let i = 0; i < rules.length; i++) {
        const match = rules[i](text);
        if (match !== undefined) {
          keyword = match;
          branch = i;
          break;
        }
      }
      const action = branch < 0 ? post : post.rules[branch];
      const template = action.dm || (newlyConnected && messages.dmNewConnection) || messages.dm || '';
      const chosen = Array.isArray(template) ? template[Math.floor(Math.random() * template.length)] : template;
      const vars = { firstName: comment.name.trim().split(/\s+/)[0], fullName: comment.name,
        resourceUrl: action.resourceUrl || '', comment: comment.text, keyword };
      return { branch, keyword, text: fill(chosen, vars), reply: fill(action.reply || '', vars),
        reaction: action.reaction || '', attachment: action.attachment || null };
    };
  }
  return { compile, fill, norm, matcher };
})();
if (typeof module !== 'undefined') module.exports = Rules;
