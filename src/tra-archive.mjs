// Records of runs that have left the live board, kept for today and yesterday.
const compact=({id,index,time,reportedDelay})=>({id,index,time,reportedDelay});

// A train can be archived, return to the board and leave again: join both parts.
export function mergeRecords(archived,live){
 const history=new Map(),delays=new Map();
 for(const run of [archived,live])if(run){
  for(const record of run.history??[])history.set(record.index+':'+record.time,compact(record));
  for(const [at,delay] of run.delays??[])delays.set(at,delay);
 }
 return {history:[...history.values()].sort((a,b)=>a.time-b.time),delays:[...delays].sort((a,b)=>a[0]-b[0])};
}
export async function archiveFinished(storage,before,after,days){
 for(const [key,run] of Object.entries(before)){
  if(after[key]||!run.history?.length||!days.includes(run.day))continue;
  await storage.put('archive:'+key,mergeRecords(await storage.get('archive:'+key),run));
 }
}
// Reads only the rows it deletes; this runs every minute.
export async function pruneArchive(storage,oldestDay){
 const old=await storage.list({prefix:'archive:',end:'archive:'+oldestDay,limit:200});
 for(const key of old.keys())await storage.delete(key);
}
