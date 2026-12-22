import { createPrivateKey, sign } from 'node:crypto';
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
export function appleToken({keyId,issuer,privateKey,music=false,now=Math.floor(Date.now()/1000)}){
 if(!keyId||!issuer||!privateKey)throw Error('Missing configuration');
 const key=signingKey(privateKey);
 if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw Error('Invalid key');
 const header=enc({alg:'ES256',kid:keyId,typ:'JWT'});
 const claims=music?{iss:issuer,iat:now,exp:now+900,origin:['https://buxme.co']}:{iss:issuer,iat:now,exp:now+600,aud:'appstoreconnect-v1'};
 const input=header+'.'+enc(claims);
 return input+'.'+sign('sha256',Buffer.from(input),{key,dsaEncoding:'ieee-p1363'}).toString('base64url');
}
export function parseSales(text,appId,appSku){
 if(!appId||!appSku)throw Error('Missing app scope'); const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
 const header=lines.shift()?.split('\t')??[];
 const idx=Object.fromEntries(header.map((v,i)=>[v,i]));
 for(const field of ['Apple Identifier','Parent Identifier','Units','Developer Proceeds','Currency of Proceeds'])if(idx[field]===undefined)throw Error('Unexpected report columns');
 const totals=new Map();let matchingRows=0;
 for(const line of lines){if(!line.trim())continue;const r=line.split('\t');if(r[idx['Apple Identifier']]!==appId&&r[idx['Parent Identifier']]!==appSku)continue;
 const units=Number(r[idx.Units]),amount=Number(r[idx['Developer Proceeds']]),currency=r[idx['Currency of Proceeds']];
 if(!Number.isSafeInteger(units)||!Number.isFinite(amount)||!r[idx.Units]?.trim()||!r[idx['Developer Proceeds']]?.trim())throw Error('Invalid sales row');
 if(amount===0 && currency!==undefined && currency.trim()===''){matchingRows++;continue;}
 if(!/^[A-Z]{3}$/.test(currency))throw Error('Invalid sales row currency');
 totals.set(currency,(totals.get(currency)??0)+units*amount);matchingRows++;
 }
 return {matchingRows,estimatedProceedsByCurrency:[...totals].map(([currency,amount])=>({currency,amount:Math.round(amount*10000)/10000}))};
}

function signingKey(input){
 let pem=input.trim().replace(/^["']|["']$/g,"").replace(/\\+[rn]/g,"\n");
 if(!pem.includes("-----BEGIN")){
   const decoded=Buffer.from(pem,"base64");
   if(!decoded.toString().includes("-----BEGIN"))return createPrivateKey({key:decoded,type:"pkcs8",format:"der"});
   pem=decoded.toString().replace(/\\+[rn]/g,"\n");
 }
 const match=pem.match(/-----BEGIN ((?:EC )?PRIVATE KEY)-----([\s\S]+?)-----END \1-----/);
 if(!match)throw Error("Invalid key format");
 return createPrivateKey("-----BEGIN "+match[1]+"-----\n"+match[2].replace(/\s/g,"")+"\n-----END "+match[1]+"-----\n");
}