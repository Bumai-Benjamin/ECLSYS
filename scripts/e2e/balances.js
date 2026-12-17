// Prints ETH balances of the admin, registrar and relayer accounts plus chain state.
require('dotenv').config();
const {Web3}=require('web3');const w=new Web3('http://127.0.0.1:7545');const art=require('../../build/contracts/NamVoting.json');
(async()=>{const c=new w.eth.Contract(art.abi,art.networks[await w.eth.net.getId()].address);
const acct={admin:'0x91764BF74fFa692B225692Cd9a4B334725ed7f20',registrar:process.env.REGISTRAR_ADDRESS,relayer:process.env.RELAYER_ADDRESS};
const o={time:new Date().toISOString(),block:Number(await w.eth.getBlockNumber()),phase:Number(await c.methods.state().call()),candidates:Number(await c.methods.contestantsCount().call()),voters:Number(await c.methods.voterCount().call())};
for(const [k,a] of Object.entries(acct))o[k]=w.utils.fromWei(await w.eth.getBalance(a),'ether');
console.log(JSON.stringify(o));})();
