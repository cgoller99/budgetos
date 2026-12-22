import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { mapPlaidAccount, summarizePlaidAccountMapping } from "../lib/plaid/mappers.ts";

const account = mapPlaidAccount({
  account:{account_id:"synthetic-external-id",name:"Synthetic Account Name",
    official_name:"Synthetic Official Name",type:"depository",subtype:"checking",mask:"7246",
    balances:{current:913.42,available:831.35}},
  itemId:"synthetic-item-id",institutionName:"Synthetic Institution",institutionLogoUrl:null,
});
const sensitive = ["synthetic-external-id","Synthetic Account Name","Synthetic Official Name","7246",
  "913.42","831.35","synthetic-item-id","Synthetic Institution",
  "synthetic-user","synthetic-connection","synthetic-provider-error"];
function assertClean(records) {
  const bytes=JSON.stringify(records);
  for(const value of sensitive) assert.ok(!bytes.includes(value), "A synthetic private field reached the log");
}
test("actual account mapping returns full data while its log contains only a count", ()=>{
  const prior=console.info;
  const captured=[];
  const before=structuredClone(account);
  console.info=(...args)=>captured.push(args);
  try { summarizePlaidAccountMapping({userId:"synthetic-user",connectionId:"synthetic-connection",
    itemId:"synthetic-item-id",accounts:[account]}); }
  finally { console.info=prior; }
  assert.equal(account.balance,913.42);
  assert.equal(account.availableBalance,831.35);
  assert.equal(account.lastFour,"7246");
  assert.deepEqual(account,before);
  assert.deepEqual(captured,[["[plaid/mapping] account ownership validation",{accountCount:1}]]);
  assertClean(captured);
});
test("all sync service success and failure log statements emit only approved aggregates", async()=>{
  const src=(await readFile(new URL("../lib/plaid/syncService.ts",import.meta.url),"utf8")).replace(/\r\n/g,"\n");
  const allowed={
    "institution name lookup failed":[],
    "transaction sync deferred":["pending"],
    "mapped accounts":["accountCount"],
    "backfilling accounts with zero persisted transactions":["accountCount"],
    "deferring historical backfill for faster user response":["deferredAccounts"],
    "investments sync skipped":[],
    "liabilities sync skipped":[],
    "credit accounts still have zero transactions after backfill":["accountCount","hasPendingError","hasBackfillError","backfillFetched"],
    "bill payment reconciliation":["transactionsLinked","billsUpdated"],
    "bill payment reconciliation failed":[],
    "connection synced":["accountsSynced","newAccounts","transactionsAdded","transactionsModified","syncAttempts","refreshRequested","historyImportDeferred"],
  };
  const capture=[];
  const failure=new Error("synthetic-provider-error");
  const context=vm.createContext({
    console:{info:(...args)=>capture.push(args),warn:(...args)=>capture.push(args)},
    account, mappedAccounts:[account],accountsNeedingBackfill:[account],newCreditAccountsWithoutTransactions:[account],
    userId:"synthetic-user", connection:{id:"synthetic-connection"},institutionName:"Synthetic Institution",
    institutionId:"synthetic-external-id", error:failure,reconcileError:failure,
    getPlaidErrorMessage:()=>failure.message, isPlaidTransactionsPendingError:()=>true,
    message:failure.message, diagnostics:{account,error:failure.message},newAccountExternalIds:["synthetic-external-id"],
    transactionResult:{added:3,modified:1,syncAttempts:1,refreshRequested:false,pendingError:failure.message},
    backfillResult:{error:failure.message,fetchedFromPlaid:2},historyImportDeferred:true,
    reconciliation:{reconcile:{transactionsLinked:2,billsUpdated:[account]}},
  });
  const found = [...src.matchAll(/^([ ]+)console\.(?:info|warn)\("\[plaid\/sync\] ([^"]+)"(?:\);|, \{\n[\s\S]*?^\1\}\);)/gm)];
  assert.equal(found.length,Object.keys(allowed).length);
  assert.equal(found.length,[...src.matchAll(/\bconsole\./g)].length);
  for(const [statement,,name] of found){
    vm.runInContext(statement,context,{timeout:200});
    const [label,data,...extra]=capture.at(-1);
    assert.equal(label,"[plaid/sync] "+name);
    assert.ok(Object.hasOwn(allowed,name));
    assert.deepEqual(Object.keys(data??{}),allowed[name]);
    assert.ok(Object.values(data??{}).every(v=>typeof v==="boolean"||Number.isSafeInteger(v)));
    assert.deepEqual(extra,[]);
  }
  assertClean(capture);
});
