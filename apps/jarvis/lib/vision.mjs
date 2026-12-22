
export function validateVision(value){
 if(value===undefined)return null;
 const fail=()=>{throw Object.assign(Error('Invalid image; use a JPEG snapshot up to 640px and 250KB.'),{status:400})};
 if(typeof value!=='string'||value.length>334000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return fail();
 const bytes=Buffer.from(value.slice(23),'base64');
 if(bytes.length<12||bytes.length>250000||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return fail();
 let i=2;while(i+4<bytes.length){if(bytes[i++]!==255)return fail();while(bytes[i]===255)i++;const m=bytes[i++];if(m===0xda||m===0xd9)return fail();const n=bytes.readUInt16BE(i);if(n<2||i+n>bytes.length)return fail();if([0xc0,0xc1,0xc2].includes(m)){if(n<8)return fail();const h=bytes.readUInt16BE(i+3),w=bytes.readUInt16BE(i+5);if(w<1||h<1||w>640||h>640)return fail();return value}i+=n}return fail()
}
