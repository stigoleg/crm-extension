/* Turns the overview into text for an e-mail, a chat or a document.
 *
 * Markdown and HTML are built side by side from the same list. Running the
 * Markdown through the renderer instead would treat every value as markup, so
 * a name like `snake_case_name` would lose its underscores. */
(function (root) {
  'use strict';
  const NS = (root.SNCRM = root.SNCRM || {});
  const LINK_TEXT = 'Open in ServiceNow';

  /* `fields`: filled-in fields in display order, as { label, text, long, href }.
   * `long` marks Markdown text, which gets a heading of its own. */
  function build({ fields, link }) {
    const { escapeHtml, render } = NS.markdown;
    const markdown = [];
    const html = [];
    let list = null;

    const endList = () => {
      if (!list) return;
      markdown.push(list.map((f) => `- **${f.label}:** ${f.text}`).join('\n'));
      html.push(`<ul>${list.map((f) => {
        const value = f.href
          ? `<a href="${escapeHtml(f.href)}">${escapeHtml(f.text)}</a>`
          : escapeHtml(f.text);
        return `<li><strong>${escapeHtml(f.label)}:</strong> ${value}</li>`;
      }).join('')}</ul>`);
      list = null;
    };

    for (const field of fields) {
      if (!field.long) {
        list = list || [];
        list.push({ ...field, text: field.text.replace(/\s+/g, ' ').trim() });
        continue;
      }
      endList();
      markdown.push(`### ${field.label}`, field.text.trim());
      html.push(`<h3>${escapeHtml(field.label)}</h3>`, render(field.text));
    }
    endList();

    if (link) {
      markdown.push(`[${LINK_TEXT}](${link})`);
      html.push(`<p><a href="${escapeHtml(link)}">${LINK_TEXT}</a></p>`);
    }
    return { markdown: markdown.join('\n\n'), html: html.join('\n') };
  }

  NS.overviewExport = { build };
})(typeof self !== 'undefined' ? self : globalThis);
