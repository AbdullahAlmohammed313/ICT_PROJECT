export function normalizeDigits(value:string):string {
  return value.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)-(c.charCodeAt(0)>=0x6f0?0x6f0:0x660)));
}
export function normalizeName(value:string):string {
  return value.normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/\s+/g,' ').trim().toLowerCase();
}
export function normalizePhone(value:string):string {
  return normalizeDigits(value).trim().replace(/[\s()-]/g,'').replace(/^(?:\+963|00963|963)(?=9[0-9]{8}$)/,'0');
}
