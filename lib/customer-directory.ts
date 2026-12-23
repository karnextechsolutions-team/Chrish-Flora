export type CustomerHistory = {order_number:string;invoice_number:string;total:number;status:string;created_at:string};
export type CustomerAccount = {id:string;name:string;email:string;active:boolean};
export type CustomerContact = {key:string;name:string;phone:string|null;email:string|null;joined:string;registered:boolean;order_count:number;spent:number;history:CustomerHistory[];accounts:CustomerAccount[]};
export function phoneKey(phone?:string|null):string {
 let digits=(phone||'').replace(/[^0-9]/g,'');
 if(digits.startsWith('00'))digits=digits.slice(2);
 if(/^07[0-9]{8}$/.test(digits))return '94'+digits.slice(1);
 if(/^7[0-9]{8}$/.test(digits))return '94'+digits;
 if(/^9407[0-9]{8}$/.test(digits))return '94'+digits.slice(3);
 return /^[1-9][0-9]{7,14}$/.test(digits)?digits:'';
}
export function displayPhone(phone?:string|null):string {
 const key=phoneKey(phone);
 return /^947[0-9]{8}$/.test(key)?'0'+key.slice(2):phone||'';
}
