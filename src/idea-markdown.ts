const tag = (name: string) => (children: string) => `<${name}>${children}</${name}>`

// Only this renderer's fixed tags and escaped text are used in the Ideas preview.
export const renderIdeaMarkdown = (source: string) => Bun.markdown.render(source, {
  text: Bun.escapeHTML,
  html: () => "",
  heading: (children, { level }) => tag(`h${Math.min(level + 2, 6)}`)(children),
  paragraph: tag("p"),
  blockquote: tag("blockquote"),
  code: (children) => `<pre><code>${children}</code></pre>`,
  list: (children, { ordered, start }) => ordered
    ? `<ol start="${Number.isSafeInteger(start) ? start : 1}">${children}</ol>` : tag("ul")(children),
  listItem: (children, { checked }) => tag("li")(`${checked === undefined ? "" : checked ? "☑ " : "☐ "}${children}`),
  hr: () => "<hr>",
  table: tag("table"), thead: tag("thead"), tbody: tag("tbody"), tr: tag("tr"), th: tag("th"), td: tag("td"),
  strong: tag("strong"), emphasis: tag("em"), codespan: tag("code"), strikethrough: tag("del"),
  link: (children, { href }) => /^https?:\/\//iu.test(href)
    ? `<a href="${Bun.escapeHTML(href)}" target="_blank" rel="noopener noreferrer">${children}</a>` : children,
  image: (children) => children,
}, { noHtmlBlocks: true, noHtmlSpans: true })
