import {Readable} from 'node:stream'
import type {IncomingMessage,ServerResponse} from 'node:http'
import {expect,it} from 'vitest'
import {openWorldDb} from '../../server/worldDb.ts'
import {createCrmHttp} from '../../server/crmHttp.ts'
it('shares reusable events through the app routes and attaches the original event once',async()=>{
 const db=openWorldDb(':memory:')
 db.putSettings({T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1})
 const service=createCrmHttp(db,{store:db.crm})
 async function send(method:string,path:string,body?:unknown){
  const req=Readable.from(body?[Buffer.from(JSON.stringify(body))]:[]) as IncomingMessage
  req.method=method;req.url='/api/crm/'+path;req.headers={host:'127.0.0.1:5173','x-wv-client':'test','content-type':'application/json'}
  let status=0,value=''
  const res={writeHead(code:number){status=code},end(data:string){value=data}} as unknown as ServerResponse
  await service.handle(req,res)
  return {status,value:JSON.parse(value)}
 }
 try{
 db.crm.command({requestId:'company',operation:'create',collection:'companies',record:{id:'colossus',name:'Colossus'}})
 db.crm.command({requestId:'event',operation:'create',collection:'interactions',record:{id:'conference',title:'SmallSat Conference',type:'event',companyIds:[],personIds:[],startAt:1000}})
 const path='companies/colossus/events'
 expect((await send('GET',path+'?online=true')).value.events).toContainEqual(expect.objectContaining({id:'saved:conference',title:'SmallSat Conference'}))
 const body={eventId:'saved:conference',requestId:crypto.randomUUID()}
 expect((await send('POST',path,body)).status).toBe(200)
 expect((await send('POST',path,body)).status).toBe(200)
 expect(db.crm.get('interactions','conference')!.companyIds).toEqual(['colossus'])
 expect(db.crm.rows('interactions')).toHaveLength(1)
 expect((await send('GET',path)).value.events).toEqual([])
 expect((await send('GET','companies/missing/events')).status).toBe(404)
 }finally{db.close()}
})

it('ranks events linked to company contacts ahead of unrelated calendar dates', async () => {
  const db = openWorldDb(':memory:')
  db.putSettings({T0:0,yPerYear:12,stepsPerYear:600,physicsSeed:42,qualityTier:'auto',firstRunComplete:true,lastBackupAt:null,autoBackupEnabled:false,createdAt:1,schemaVersion:1})
  try {
    const { ReaderEvents } = await import('../../server/readerEvents.ts')
    const add = (collection: 'companies'|'people'|'interactions', record: { id: string } & Record<string, unknown>) =>
      db.crm.command({ requestId: record.id, operation: 'create', collection, record })
    add('companies', { id: 'northwood', name: 'Northwood', domain: 'northwoodspace.io' })
    add('people', { id: 'griffin', fullName: 'Griffin', companyIds: ['northwood'] })
    add('interactions', { id: 'coffee', type: 'event', title: 'Coffee', personIds: ['griffin'], startAt: 100 })
    add('interactions', { id: 'holiday', type: 'event', title: 'Holiday', startAt: 200 })
    const scope = { key: 'one', type: 'company' as const, id: 'northwood' }
    const result = await new ReaderEvents(db.crm).suggestions(scope, 200, false, () => {})
    expect(result.events.map(row => row.id)).toEqual(['saved:coffee', 'saved:holiday'])
    expect(result.events[0].matchReason).toBe('Linked to a company contact')
    expect(db.crm.get('interactions', 'coffee')!.companyIds).toEqual([])
  } finally { db.close() }
})

it('searches every readable calendar across history and continues past provider page limits', async () => {
 const {ReaderEvents}=await import('../../server/readerEvents.ts')
 const db=openWorldDb(':memory:'), calls: Record<string,unknown>[]=[]
 const now=Date.UTC(2026,11,2), scope={key:'scope',type:'person' as const,id:'jeff'}
 const calendar={status:async()=>({accounts:[{id:'one',connected:true,capabilities:['calendar']}]}),
 calendars:async()=>({complete:true,calendars:Array.from({length:7},(_,i)=>({id:String(i),summary:'Calendar '+i,accessRole:'reader',selected:i===0,primary:i===0}))}),
 events:async(input:Record<string,unknown>)=>{calls.push(input);return {events:[{id:input.calendarId+'-'+(input.pageToken||'first'),accountId:'one',calendarId:String(input.calendarId),iCalUID:'',title:'Francis dinner',body:'',status:'confirmed',startAt:now-86400000,endAt:now,timezone:'UTC',allDay:false,htmlLink:'',originalStartTime:'',organizer:{email:''},attendees:[]}],nextPageToken:input.pageToken==='third'?null:input.pageToken==='second'?'third':'second'}}}
 try{
 const service=new ReaderEvents(db.crm,calendar as never)
 let result=await service.suggestions(scope,now,true,()=>{},{query:'francis'})
 expect(result.events).toHaveLength(7);expect(calls).toHaveLength(7)
 expect(calls.every(call=>call.allHistory===true&&call.query==='francis'&&call.timeMin==='')).toBe(true)
 result=await service.suggestions(scope,now,true,()=>{},{query:'francis',cursor:result.nextCursor})
 expect(result.events).toHaveLength(7)
 result=await service.suggestions(scope,now,true,()=>{},{query:'francis',cursor:result.nextCursor})
 expect(result.events).toHaveLength(7);expect(result.nextCursor).toBeNull()
 const browse=await service.suggestions(scope,now,true,()=>{})
 expect(browse.nextCursor).toBeTruthy()
 await expect(service.suggestions({...scope,key:'another'},now,true,()=>{},{cursor:browse.nextCursor})).rejects.toThrow('expired')
 }finally{db.close()}
})
