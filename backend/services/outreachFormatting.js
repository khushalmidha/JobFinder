const INLINE_FORMAT = 'inline-v1';

function formattingRanges(body) {
  return Array.from(body.matchAll(/\*\*([^\r\n*]+)\*\*|==([^\r\n=]+)==/g), match => ({
    start: match.index,
    end: match.index + match[0].length,
    kind: match[1] === undefined ? 'highlight' : 'bold'
  }));
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function htmlText(value) {
  return value.split(/(https?:\/\/[^\s<>"'\[\]()]+)/gi).map((part, index) => {
    if (index % 2 === 0) return escapeHtml(part).replace(/\r\n|\r|\n/g, '<br>');
    const link = part.replace(/[),.;!?]+$/, '');
    return '<a href="' + escapeHtml(link) + '">' + escapeHtml(link) + '</a>' + escapeHtml(part.slice(link.length));
  }).join('');
}

function formatOutreachBody(body, format) {
  if (format !== INLINE_FORMAT) return { text: body };
  const ranges = formattingRanges(body);
  if (!ranges.length) return { text: body };
  let position = 0, plain = '', html = '';
  for (const { start, end, kind } of ranges) {
    const before = body.slice(position, start);
    const content = body.slice(start + 2, end - 2);
    plain += before + content;
    html += htmlText(before) + (kind === 'bold'
      ? '<strong>' + htmlText(content) + '</strong>'
      : '<span style="background-color:#fff1a8;color:#202124">' + htmlText(content) + '</span>');
    position = end;
  }
  const rest = body.slice(position);
  return { text: plain + rest, html: '<div style="font-family:Arial,sans-serif;line-height:1.5">' + html + htmlText(rest) + '</div>' };
}

module.exports = { INLINE_FORMAT, formattingRanges, formatOutreachBody };
