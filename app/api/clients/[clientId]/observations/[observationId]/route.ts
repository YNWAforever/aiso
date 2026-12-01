import {loadAuthenticatedObservationDetail,observationErrorResponse} from '@/lib/observations/service'
type Context={params:Promise<{clientId:string;observationId:string}>}
export async function GET(request:Request,{params}:Context):Promise<Response>{
  try{
    const {clientId,observationId}=await params
    const query = new URL(request.url).searchParams
    const version = query.has('v') ? query.getAll('v').join(',') : null
    const observation = await loadAuthenticatedObservationDetail(clientId, observationId, query.get('run'), version)
    return Response.json({observation},{headers:{'Cache-Control':'no-store'}})
  }catch(error){return observationErrorResponse(error)}
}
