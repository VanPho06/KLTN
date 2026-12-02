// Keep the original accented text while finding literal accent-insensitive ranges.
function fold(value: string) { return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[đĐ]/g,'d').toLowerCase(); }
export function highlightParts(value: string, raw: string, phone = false): {text:string;matched:boolean}[] {
  const q = fold(raw.trim()).replace(/\s+/g,' ');
  const term = phone ? q.replace(/[\s().-]/g,'') : q;
  if (!term) return [{text:value,matched:false}];
  let normalized = ''; const starts:number[] = [], ends:number[] = [];
  let offset=0;
  for (const char of value) {
    const start=offset; offset+=char.length;
    const piece=fold(char);
    if (!piece) { if(ends.length)ends[ends.length-1]=offset; continue; }
    for (const c of piece) {
      if (/\s/u.test(c) && normalized.endsWith(' ')) {ends[ends.length-1]=offset;continue;}
      const out=/\s/u.test(c)?' ':c; normalized+=out;
      for(let j=0;j<out.length;j++){starts.push(start);ends.push(offset);}
    }
  }
  const parts:{text:string;matched:boolean}[]=[]; let from=0, at=0;
  while ((at=normalized.indexOf(term,at))!==-1) {
    const start=starts[at]!,end=ends[at+term.length-1]!;
    if(start>=from){if(start>from)parts.push({text:value.slice(from,start),matched:false});parts.push({text:value.slice(start,end),matched:true});from=end;}
    at+=term.length;
  }
  if(from<value.length)parts.push({text:value.slice(from),matched:false});
  return parts.length?parts:[{text:value,matched:false}];
}
