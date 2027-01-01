import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { admin, basic, onlineClient, createUser, unusedYears } from "./local-api.mjs";
import { openPage } from "./navigation.mjs";
import AxeBuilder from "@axe-core/playwright";

const cashier=await onlineClient();
// Two days of a year of this run's own, so that it passes again on the same stack.
const [Y]=await unusedYears(cashier,3500,3690), day=Y+"-09-02";
const year=await cashier("years",{Name:"Synthetic receipt allocations "+Y,Starts:day,Ends:day});
const event=await cashier("events",{Name:"Synthetic bar",Starts:day,Ends:day,Year:year.ID});
const ledger=(await cashier("events?year="+year.ID)).find(e=>e.General);
const wallet=randomUUID();
const receipt=randomUUID();
const make=(Target,Kind,Data)=>({ID:randomUUID(),Target,Kind,Data:{Label:Kind,Date:day,...Data}});
const count=(Phase,Amount)=>make("count:"+createHash("sha256").update(wallet+"|"+Phase).digest("hex").slice(0,32),"count",{
  Phase,Amount,Wallet:wallet,Fields:{countMode:"amount",countScope:"wallet"},
});
await cashier("online?event="+ledger.ID,{Ops:[make(receipt,"income",{Amount:6000,Label:"Cashbook takings",Method:"Bar"})]});
await cashier("online?event="+event.ID,{Ops:[make(wallet,"wallet",{Label:"Blue wallet"}),count("Anfang",10000),
 make(randomUUID(),"supply",{Amount:2000,Account:"main",Wallet:wallet,To:wallet}),
 make(randomUUID(),"skim",{Amount:3000,Wallet:wallet,Account:wallet,To:"main"}),count("Ende",15000),
 make(randomUUID(),"return",{Amount:15000,Wallet:wallet,Account:wallet,To:"main"}),
]});
let writer;
for (const role of ["Read","Write"]) {
  const limited = "receipt-"+role.toLowerCase()+"-"+randomUUID().slice(0,8), password=randomUUID();
  await createUser(admin,{Name:limited,Password:password,Role:role,Event:event.ID});
  const scoped=await onlineClient(basic(limited,password));
  const candidates=await scoped("events/wallet-links?event="+event.ID+"&wallet="+wallet);
  if (role === "Write") {
    // Write keeps the books of every workspace and finds the cashbook receipt without a grant.
    assert.deepEqual(candidates.map(c=>[c.ID,c.Available]),[[receipt,6000]]);
    writer=scoped;
    continue;
  }
  assert.deepEqual(candidates,[]);
  await scoped("events/wallet-links",{Event:event.ID,Wallet:wallet,Receipt:receipt,SourceRevision:1,Counted:6000,
    Amount:6000,Revision:0,PostRevision:0,Request:randomUUID()},403);
}
// Write allocates a receipt in a fiscal year it holds no grant in, and the link is saved.
// The year is separate, so the allocation below in the browser stays the first of its receipt.
{
  const other=Y+"-09-03";
  const otherYear=await cashier("years",{Name:"Synthetic write allocation "+Y,Starts:other,Ends:other});
  const otherEvent=await cashier("events",{Name:"Synthetic second bar",Starts:other,Ends:other,Year:otherYear.ID});
  const otherLedger=(await cashier("events?year="+otherYear.ID)).find(e=>e.General);
  const otherWallet=randomUUID(), otherReceipt=randomUUID();
  const on=op=>({...op,Data:{...op.Data,Date:other}});
  const otherCount=(Phase,Amount)=>on(make("count:"+createHash("sha256").update(otherWallet+"|"+Phase).digest("hex").slice(0,32),"count",{
    Phase,Amount,Wallet:otherWallet,Fields:{countMode:"amount",countScope:"wallet"},
  }));
  await cashier("online?event="+otherLedger.ID,{Ops:[on(make(otherReceipt,"income",{Amount:6000,Label:"Second takings",Method:"Bar"}))]});
  await cashier("online?event="+otherEvent.ID,{Ops:[on(make(otherWallet,"wallet",{Label:"Green wallet"})),otherCount("Anfang",10000),
   on(make(randomUUID(),"supply",{Amount:2000,Account:"main",Wallet:otherWallet,To:otherWallet})),
   on(make(randomUUID(),"skim",{Amount:3000,Wallet:otherWallet,Account:otherWallet,To:"main"})),otherCount("Ende",15000),
   on(make(randomUUID(),"return",{Amount:15000,Wallet:otherWallet,Account:otherWallet,To:"main"})),
  ]});
  await writer("events/wallet-links",{Event:otherEvent.ID,Wallet:otherWallet,Receipt:otherReceipt,SourceRevision:1,Counted:6000,
    Amount:6000,Revision:0,PostRevision:0,Request:randomUUID()});
  const saved=await writer("events/wallet-links?event="+otherEvent.ID+"&wallet="+otherWallet);
  assert.deepEqual(saved.map(c=>[c.ID,c.Assigned,c.Revision]),[[otherReceipt,6000,1]]);
}
const browser=await chromium.launch({executablePath:process.env.BONFIRE_BROWSER});
try{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const base=process.env.BONFIRE_URL;
 const res=await context.request.post(base+"/api/login",{headers:{Authorization:admin}});
 assert.equal(res.status(),200);
 const page=await context.newPage();
 page.setDefaultTimeout(10000);
 await page.goto(base);
 await page.locator("#menu-toggle").click();
 await page.locator("#fiscal-switch summary").click();await page.locator('[data-fiscal="'+year.ID+'"]').click();
 await page.locator("#sidebar").waitFor({state:"hidden"});
 await openPage(page,"Events");await page.locator('[data-space="'+event.ID+'"]').click();
 await page.locator('.tabs [data-page="Geldtaschen"]').click();
 // On a phone the wallet is one line, which unfolds to what became of its takings.
 const line=page.locator(".wallet-line > summary"), plain=async locator=>(await locator.innerText()).replace(/\s+/g," ").trim();
 assert.equal(await plain(line),"Blue wallet counted € 150,00 · returned € 150,00 + € 60,00");
 // A window as narrow as a tablet has the table, which scrolls sideways.
 await page.setViewportSize({width:780,height:844});
 const walletRow=page.getByRole("row").filter({has:page.getByRole("rowheader",{name:"Blue wallet",exact:true})});
 const cells=await walletRow.getByRole("cell").allTextContents();
 // The keyboard reaches it as a named region.
 const scroll=await new AxeBuilder({page}).withRules(["scrollable-region-focusable"]).analyze();
 assert.deepEqual(scroll.violations.map(v=>v.id),[]);
 await page.getByRole("region",{name:"Wallets, scrollable sideways"}).waitFor();
 assert.deepEqual(cells.map(s=>s.replace(/\s/g,"").split("·")[0]),["€100,00","€150,00","€150,00","€0,00","€60,00"]);
 await page.setViewportSize({width:390,height:844});
 await line.click();
 await page.getByText(/Returned since count\s+€\s*150,00 · Still held\s+€\s*0,00/).waitFor();
 await page.getByRole("button",{name:"Assign existing receipt",exact:true}).click();
 const dialog=page.getByRole("dialog");
 await dialog.waitFor().catch(async err => { throw new Error("Allocation dialog: "+await page.locator("#notice").innerText(),{cause:err}); });
 // Keep both navigation buttons visible on page two while switching searches.
 const pages = "**/api/events/wallet-links?*";
 const search = dialog.locator("[data-receipt-search]");
 const previous = dialog.getByRole("button", {name:"Previous receipts"});
 const next = dialog.getByRole("button", {name:"More receipts"});
 let releaseSearch;
 const delayedSearch = new Promise(resolve => { releaseSearch = resolve; });
 await page.route(pages, async route => {
   const params = new URL(route.request().url()).searchParams;
   if (params.get("search") === "Pagination fixture") {
     const offset = Number(params.get("page")) * 100;
     const items = Array.from({length:101}, (_, i) => ({ID:"page-" + (offset+i), Label:"Sample " + (offset+i),
       Workspace:"Synthetic cashbook", Date:day, Total:1000, Available:1000, Assigned:0}));
     return route.fulfill({json:items});
   }
   await delayedSearch;
   await route.continue();
 });
 await search.fill("Pagination fixture");
 await next.click();
 await dialog.locator('option[value="page-100"]').waitFor({state:"attached"});
 // A sum typed for one receipt goes, with the line below it, when others arrive.
 const share = dialog.getByLabel("Amount allocated to this count in EUR"), sum = dialog.locator(".amount-note");
 await share.fill("12+3");
 await share.press("Tab");
 await sum.getByText("12+3 = € 15,00").waitFor();
 const request = page.waitForRequest(req => req.url().includes("search=Cashbook"));
 await search.fill("Cashbook takings");
 await request;
 assert.equal(await share.inputValue(), "15,00");
 assert.ok(await previous.isDisabled());
 assert.ok(await next.isDisabled());
 releaseSearch();
 await dialog.locator('option[value="' + receipt + '"]').waitFor({state:"attached"});
 assert.deepEqual([await share.inputValue(), await sum.count()], ["", 0]);
 await dialog.getByLabel("Cashbook receipt",{exact:true}).selectOption(receipt);
 assert.ok(await previous.isHidden());
 assert.ok(await next.isHidden());
 await page.unroute(pages);
 await dialog.getByLabel("Amount allocated to this count in EUR").fill("60");
 await dialog.getByRole("button",{name:"Save allocation"}).click();
 await dialog.waitFor({state:"hidden"});
 await page.getByText(/Linked cashbook receipts\s+€\s*60,00.*Remaining\s+€\s*0,00/).waitFor();
 assert.equal(await page.getByRole("button",{name:"Post remaining income"}).count(),0);
 const view=(await cashier("events?year="+year.ID+"&overview=1")).find(e=>e.ID===event.ID);
 assert.equal(view.ReceiptsCents,6000);
 const links=await cashier("events/wallet-links?event="+ledger.ID+"&receipt="+receipt);
 assert.deepEqual(links.map(l=>[l.EventName,l.WalletName,l.Amount]),[["Synthetic bar","Blue wallet",6000]]);
 const journal=(await cashier("online?event="+event.ID,{})).entries;
 assert.equal(journal.filter(r=>r.Kind==="income").length,0);
 console.log("PASS full wallet return retains historical count, mobile allocation attributes the existing receipt with no second journal movement");

 // A revised count may be smaller than either of two previous allocations. It must
 // still be possible to release one receipt at a time using the cashier's normal dialog.
 const second=randomUUID();
 await cashier("online?event="+ledger.ID,{Ops:[make(second,"income",{Amount:3000,Label:"Second cash receipt",Method:"Bar"})]});
 async function assign(source,euros,reason="") {
   await page.getByRole("button",{name:"Assign existing receipt"}).click();
   await dialog.getByLabel("Cashbook receipt",{exact:true}).selectOption(source);
   await dialog.getByLabel("Amount allocated to this count in EUR").fill(euros);
   await dialog.getByLabel("Reason for correction").fill(reason);
   await dialog.getByRole("button",{name:"Save allocation"}).click();
   await dialog.waitFor({state:"hidden"});
 }
 await assign(receipt,"30","Split between the two verified receipts");
 assert.ok(await page.locator('[data-link-wallet="' + wallet + '"]').evaluate(button => document.activeElement === button));
 await assign(second,"30");
 const end=journal.find(r=>r.Kind==="count" && r.Data.Phase==="Ende");
 await cashier("online?event="+event.ID,{Ops:[{ID:randomUUID(),Target:end.ID,Kind:"count",Base:end.Revision,
   Data:{...end.Data,Amount:10000,Note:"Corrected closing observation"}}]});
 await page.getByRole("button",{name:"Refresh entries"}).click();
 await page.getByText(/Counted takings\s+€\s*10,00/).waitFor();
 await assign(receipt,"0","Release the first share after the recount");
 await page.getByText(/Linked cashbook receipts\s+€\s*30,00/).waitFor();
 await assign(second,"10","Keep only the amount supported by the recount");
 await page.getByText(/Linked cashbook receipts\s+€\s*10,00.*Remaining\s+€\s*0,00/).waitFor();
 console.log("PASS two allocations can be unwound through the mobile wallet dialog after a correction leaves both above the new count");

 // Two counted wallets are posted in one step; change and the wallet of an expense start from what is known.
 const fair=await cashier("events",{Name:"Synthetic two bars",Starts:day,Ends:day,Year:year.ID});
 const red=randomUUID(), gold=randomUUID();
 const counted=(id,Phase,Amount)=>make("count:"+createHash("sha256").update(id+"|"+Phase).digest("hex").slice(0,32),"count",{
   Phase,Amount,Wallet:id,Fields:{countMode:"amount",countScope:"wallet"},
 });
 await cashier("online?event="+fair.ID,{Ops:[make(red,"wallet",{Label:"Red wallet"}),make(gold,"wallet",{Label:"Gold wallet"}),
   counted(red,"Anfang",5000),counted(gold,"Anfang",5000),
   make(randomUUID(),"supply",{Amount:1000,Account:"Main safe",Wallet:red,To:red}),
   counted(red,"Ende",9000),counted(gold,"Ende",7500)]});
 await openPage(page,"Events");await page.locator('[data-space="'+fair.ID+'"]').click();
 await page.locator('.tabs [data-page="Geldtaschen"]').click();
 await page.getByRole("button",{name:"Post income of all 2 counted wallets",exact:true}).click();
 // Each wallet is listed with the date of its closing count, which the posting takes.
 const countDay=day.split("-").reverse().join("/");
 await dialog.getByText("Red wallet · "+countDay+" · € 30,00").waitFor();
 await dialog.getByText("Gold wallet · "+countDay+" · € 25,00").waitFor();
 await dialog.getByRole("button",{name:"Book new income of € 55,00",exact:true}).click();
 await dialog.waitFor({state:"hidden"});
 const posted=(await cashier("online?event="+fair.ID,{})).entries.filter(r=>r.Kind==="income").map(r=>[r.Data.Wallet,r.Data.Amount]).sort();
 assert.deepEqual(posted,[[gold,2500],[red,3000]].sort());
 assert.equal(await page.getByRole("button",{name:"Post income of all 2 counted wallets"}).count(),0);
 await page.getByText("Add or remove wallets, change money",{exact:true}).click();
 await page.locator('[data-wallet-action="supply"]').click();
 assert.equal(await dialog.locator("[name=Account]").inputValue(),"Main safe");
 await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
 console.log("PASS all counted wallets posted in one step and the change source prefilled");
}finally{await browser.close();}
