(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FWRJsonRpc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const JSONRPC_DECODER_VERSION = '1.0.0';
const CHAIN_FAMILIES = [
  [/^eth_|^net_|^web3_|^wallet_|^personal_sign$|^eth_signTypedData/, 'ethereum-json-rpc'],
  [/^(getBalance|getAccountInfo|sendTransaction|simulateTransaction|getLatestBlockhash|getSignatureStatuses|getTokenAccountsByOwner|getRecentBlockhash|signAndSendTransaction)$/, 'solana-json-rpc'],
  [/^(getblock|getrawtransaction|sendrawtransaction|getblockchaininfo|getmempoolinfo)$/i, 'bitcoin-json-rpc'],
  [/^(chain_|state_|system_|author_|rpc_)/, 'substrate-json-rpc'],
  [/^(query|tx|broadcast_tx|abci_)/, 'tendermint-json-rpc']
];
const SENSITIVE_METHODS = /^(eth_sendTransaction|eth_sendRawTransaction|eth_sign|personal_sign|eth_signTypedData(_v[34])?|wallet_switchEthereumChain|wallet_addEthereumChain|wallet_requestPermissions|eth_requestAccounts|sendTransaction|signAndSendTransaction|sendrawtransaction|author_submitExtrinsic|broadcast_tx_(sync|async|commit))$/;
const CHAIN_PREFIX = /^(eth_|net_|web3_|wallet_|personal_sign$|chain_|state_|system_|author_|rpc_|getLatestBlockhash$|getSignatureStatuses$|getTokenAccountsByOwner$|signAndSendTransaction$|sendrawtransaction$|getblockchaininfo$|getrawtransaction$)/;

function family(method) { for (const [pattern, name] of CHAIN_FAMILIES) if (pattern.test(method)) return name; return 'json-rpc'; }

function summarizeParams(params) {
  if (params === undefined) return undefined;
  const text = JSON.stringify(params);
  return { type: Array.isArray(params) ? 'array' : typeof params, length: Array.isArray(params) ? params.length : undefined, preview: text.length > 400 ? `${text.slice(0, 400)}…` : text, bytes: text.length };
}

function describeMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const isRequest = typeof message.method === 'string';
  const isResponse = Object.prototype.hasOwnProperty.call(message, 'result') || Object.prototype.hasOwnProperty.call(message, 'error');
  if (!isRequest && !isResponse) return null;
  const versioned = message.jsonrpc === '2.0' || message.jsonrpc === '1.0';
  const method = isRequest ? message.method : undefined;
  // Unversioned {method,...} JSON is only treated as RPC when the method carries a known chain prefix; plain API words (login, sendTransaction) are not.
  if (!versioned && !(method && CHAIN_PREFIX.test(method))) return null;
  const out = { protocol: 'json-rpc', decoder: 'json-rpc-best-effort', jsonrpc_version: message.jsonrpc || 'unversioned', message_kind: isRequest ? (message.id === undefined ? 'notification' : 'request') : (message.error ? 'error' : 'result'), message_id: message.id === undefined ? undefined : String(message.id).slice(0, 100), method, chain_family: method ? (versioned || CHAIN_PREFIX.test(method) ? family(method) : 'json-rpc') : undefined, sensitive_method: method ? Boolean(SENSITIVE_METHODS.test(method) && (versioned ? family(method) !== 'json-rpc' || /^(eth_|personal_|wallet_)/.test(method) : CHAIN_PREFIX.test(method))) : undefined, versioned, params: summarizeParams(message.params) };
  if (isResponse) { out.result_preview = message.result === undefined ? undefined : (() => { const text = JSON.stringify(message.result); return text.length > 400 ? `${text.slice(0, 400)}…` : text; })(); if (message.error) out.error = { code: message.error.code, message: String(message.error.message || '').slice(0, 300) }; }
  if (method === 'eth_sendTransaction' && Array.isArray(message.params) && message.params[0] && typeof message.params[0] === 'object') { const tx = message.params[0]; out.transaction = { from: tx.from, to: tx.to, value: tx.value, data_length: typeof tx.data === 'string' ? tx.data.length : undefined, data_selector: typeof tx.data === 'string' ? tx.data.slice(0, 10) : undefined, chain_id: tx.chainId }; }
  if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') { const p = Array.isArray(message.params) ? message.params[0] : null; if (p && typeof p === 'object') out.chain = { chain_id: p.chainId, chain_name: p.chainName, rpc_urls: Array.isArray(p.rpcUrls) ? p.rpcUrls.slice(0, 5) : undefined }; }
  return out;
}

/** Decode JSON-RPC request/response/batch messages from a text payload (WebSocket frame or HTTP body). Derived; returns { messages, error }. */
function decodeJsonRpc(payload) {
  if (typeof payload !== 'string' || payload.length < 2) return { messages: [], error: null };
  const trimmed = payload.trim();
  if (!/^[[{]/.test(trimmed) || !/"(jsonrpc|method|result|error)"/.test(trimmed)) return { messages: [], error: null };
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch (error) { return { messages: [], error: `json-parse-failed: ${error.message}` }; }
  const candidates = Array.isArray(parsed) ? parsed : [parsed];
  const messages = [];
  for (const candidate of candidates) { const described = describeMessage(candidate); if (described) { if (Array.isArray(parsed)) described.batch_size = candidates.length; messages.push(described); } }
  return { messages, error: null };
}

return { decodeJsonRpc, describeMessage, JSONRPC_DECODER_VERSION };
});
