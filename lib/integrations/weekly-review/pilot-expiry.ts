export const warningWindow=4*60*60*1000

/** Use absolute UTC instants. Expiry is exclusive, including when resuming a suspended tab. */
export function expiryState(until:string,now:number){
  const remaining=Date.parse(until)-now
  if(!Number.isFinite(remaining) || remaining<=0) return 'expired'
  return remaining<=warningWindow?'soon':'later'
}

export function nextExpiryChange(until:string,now:number){
  const state=expiryState(until,now)
  if(state==='expired') return Infinity
  return Date.parse(until)-(state==='later'?warningWindow:0)
}
