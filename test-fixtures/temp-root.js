'use strict';
const fs = require('node:fs');
const { spawn } = require('node:child_process');
/**
 * Remove a test's temp root. Chromium may still hold files (Windows: EBUSY/EPERM on DIPS, LOCK and the profile) while the Electron
 * process that owns them is running, and Electron tests call this just before they exit, so retrying in-process cannot succeed. When
 * the removal fails, a detached clean-up process waits for this process to exit and keeps trying to remove the folder for up to 10 minutes (Chromium helper processes can outlive it). A passed test never
 * fails over temp cleanup.
 */
function removeTempRoot(root) {
  if (!root) return;
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); return; } catch (error) { console.error(`temp-root: removing ${root} after this process exits (${error.code || error.message})`); }
  try {
    const script = 'const fs=require("fs");const [root,pid]=process.argv.slice(1);const alive=()=>{try{process.kill(Number(pid),0);return true}catch(_){return false}};' +
      'let n=0;const t=setInterval(()=>{n+=1;if(alive()&&n<120)return;try{fs.rmSync(root,{recursive:true,force:true})}catch(_){}if(!fs.existsSync(root)||n>1200)clearInterval(t)},500);'; // after exit, keep trying for up to 10 minutes: Chromium helper processes can hold files a while longer
    const child = spawn(process.execPath, ['-e', script, root, String(process.pid)], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    child.unref();
  } catch (_) { /* cleanup only */ }
}
module.exports = { removeTempRoot };
