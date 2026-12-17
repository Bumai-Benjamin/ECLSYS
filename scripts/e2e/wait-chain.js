// Waits until a contract value changes. Usage: node wait-chain.js <candidates|phase|voters> <target> [timeoutSec]
const {Web3}=require('web3');const w=new Web3('http://127.0.0.1:7545');const art=require('../../build/contracts/NamVoting.json');
const [what,target,to]=[process.argv[2],Number(process.argv[3]),Number(process.argv[4]||300)];
(async()=>{const c=new w.eth.Contract(art.abi,art.networks[await w.eth.net.getId()].address);
const read=async()=>Number(what==='phase'?await c.methods.state().call():what==='voters'?await c.methods.voterCount().call():await c.methods.contestantsCount().call());
const end=Date.now()+to*1000;
const tick=async()=>{const v=await read();if(v>=target){console.log(what,'=',v,'at block',Number(await w.eth.getBlockNumber()));process.exit(0);}
if(Date.now()>end){console.log('TIMEOUT',what,'=',v);process.exit(2);}setTimeout(tick,2000);};tick();})();
