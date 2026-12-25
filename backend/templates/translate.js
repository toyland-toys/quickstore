const WORDS = {{ words|tojson }};
const fill = (text, args) => text.replace(/\{(\d)\}/g, (all, i) => args[i] ?? all);
// Looks English text up in the page's language. The result is plain text:
// escape it before it goes into HTML.
const T = (text, ...args) => fill(WORDS[text] || text, args);
// The same for a finished sentence from the server, such as "Only 3 of Kite left".
function Tmatch(text){
  if(WORDS[text]) return WORDS[text];
  for(const key of Object.keys(WORDS)){
    if(!/\{\d\}/.test(key) || key.replace(/\{\d\}/g,'').trim().length < 6) continue;
    const m = new RegExp('^'+key.split(/\{\d\}/).map(p=>p.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('(.+?)')+'$').exec(text);
    if(m) return fill(WORDS[key], m.slice(1));
  }
  return text;
}
