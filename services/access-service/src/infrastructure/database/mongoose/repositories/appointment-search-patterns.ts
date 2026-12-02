const escapeRegex=(value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const vietnamese:Record<string,string>={a:'aàáảãạăằắẳẵặâầấẩẫậ',e:'eèéẻẽẹêềếểễệ',i:'iìíỉĩị',o:'oòóỏõọôồốổỗộơờớởỡợ',u:'uùúủũụưừứửữự',y:'yỳýỷỹỵ',d:'dđ'};
export function appointmentSearchPatterns(term:string){
  const folded=term.normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().trim().replace(/\s+/g,' ');
  const name=Array.from(folded,c=>c===' '?'\\s+':vietnamese[c]?'['+vietnamese[c]+']':escapeRegex(c)).join('');
  return {code:new RegExp(escapeRegex(term),'i'),name:new RegExp(name||'(?!)','i')};
}
