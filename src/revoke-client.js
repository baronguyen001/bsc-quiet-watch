// Runs in the browser on the local revoke page. The wallet shows the transaction and signs it.
const data = document.getElementById('revoke').dataset;
const say = (text) => { document.getElementById('state').textContent = text; };
const button = document.getElementById('go');
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function follow(hash) {
  for (let i = 0; i < 40; i += 1) {
    const response = await fetch(`/status?${new URLSearchParams({ owner: data.owner, token: data.token, spender: data.spender, hash })}`);
    if (response.ok) {
      const s = await response.json();
      const path = s.relayed
        ? 'It was sent through the mixnet.'
        : 'Your wallet sent it through a different RPC, not through the mixnet. Check the RPC URL of this network in your wallet.';
      if (s.mined === false) return say(`The transaction failed on chain. ${path} Hash: ${hash}`);
      if (s.mined && s.allowance === '0') return say(`Done. The allowance is now 0. ${path} Hash: ${hash}`);
      say(`Waiting for the chain. ${path} Hash: ${hash}`);
    }
    await wait(3000);
  }
  return say(`Not confirmed yet. Look up the hash later: ${hash}`);
}

button.onclick = async () => {
  if (!window.ethereum) return say('No wallet extension found in this browser.');
  button.disabled = true;
  try {
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (accounts[0]?.toLowerCase() !== data.owner) return say('Select the wallet shown above in your extension, then try again.');
    const chain = await window.ethereum.request({ method: 'eth_chainId' });
    if (Number(chain) !== Number(data.chain)) return say(`Switch your wallet to chain ${data.chain}, then try again.`);
    say('Check the transaction in your wallet. It should set the allowance to 0 and send no coins.');
    const hash = await window.ethereum.request({
      method: 'eth_sendTransaction',
      params: [{ from: data.owner, to: data.token, value: '0x0', data: data.call }],
    });
    await follow(hash);
  } catch (error) {
    say(error?.code === 4001 ? 'You rejected it. Nothing was sent.' : `Not sent: ${error?.message ?? error}`);
  } finally {
    button.disabled = false;
  }
  return undefined;
};
