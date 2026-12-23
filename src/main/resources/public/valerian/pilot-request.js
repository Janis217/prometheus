// The model is asked at every step of a mission, so a brief outage must not end the run. Only failures
// that can pass on their own are retried. The robot waits and never acts without an answer.
const attempts=5;
export async function askPilot(send,{signal=null,pause=milliseconds=>new Promise(done=>setTimeout(done,milliseconds))}={}){
  for(let attempt=1;;attempt++){
    let response=null,failure=null;
    try{response=await send();}catch(error){failure=error;}
    signal?.throwIfAborted();
    if(response?.ok)return response.json();
    if(attempt===attempts||response&&response.status!==502)
      throw new Error(`AI pilot paused (${response?.status??failure.message}). Resume to retry.`);
    await pause(1000*2**(attempt-1));
    signal?.throwIfAborted();
  }
}
