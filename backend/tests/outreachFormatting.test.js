const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simpleParser } = require('mailparser');
const nodemailer = require('nodemailer');
const { formattingRanges, formatOutreachBody } = require('../services/outreachFormatting');

test('email preserves formatted HTML and marker-free plain text, with escaped content and safe links', async () => {
  const raw = 'Hi, **Java & Redis**\n==Top 50==\n<em>literal</em> https://example.org/resume?a=1&b=2';
  const body = formatOutreachBody(raw, 'inline-v1');
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const output = await transport.sendMail({ from: 'test@example.org', to: 'recipient@example.org', ...body });
  const message = await simpleParser(output.message);
  assert.equal(message.text.trim(), 'Hi, Java & Redis\nTop 50\n<em>literal</em> https://example.org/resume?a=1&b=2');
  assert.match(message.html, /<strong>Java &amp; Redis<\/strong>/);
  assert.match(message.html, /background-color:#fff1a8;color:#202124">Top 50/);
  assert.match(message.html, /&lt;em&gt;literal&lt;\/em&gt;/);
  assert.match(message.html, /href="https:\/\/example.org\/resume\?a=1&amp;b=2"/);
  assert.deepEqual(formattingRanges(raw).map(({start,end,kind})=>[kind,raw.slice(start+2,end-2)]), [['bold','Java & Redis'],['highlight','Top 50']]);
});
test('old approved plain messages and unmatched markers stay literal', () => {
  assert.deepEqual(formatOutreachBody('**plain** ==text=='), {text:'**plain** ==text=='});
  assert.deepEqual(formatOutreachBody('**unfinished', 'inline-v1'), {text:'**unfinished'});
});
