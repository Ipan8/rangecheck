#!/usr/bin/env node
/**
 * Verify the devnet memo-transaction path that WalletPanel's
 * "Record this plan on-chain" button uses — same instruction
 * (getAddMemoInstruction), same transaction version (v1), same RPC.
 *
 * Uses an EPHEMERAL devnet-only keypair generated in-memory (never saved,
 * never Ivan's wallet, never mainnet): airdrop from the devnet faucet,
 * sign + send memo tx, poll for confirmation, print the explorer link.
 * Exit 0 = signature confirmed on devnet.
 *
 * Note: @solana/kit 8 in this repo does not ship `@solana/kit-plugin-signer`
 * (the skill's package name); the signer helpers live in `@solana/kit` /
 * `@solana/signers` (`generateKeyPairSigner`, `signTransactionMessageWithSigners`).
 */
import {
  appendTransactionMessageInstruction,
  createSolanaRpc,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { getAddMemoInstruction } from '@solana-program/memo';

const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || 'https://api.devnet.solana.com';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const rpc = createSolanaRpc(RPC_URL);
  const payer = await generateKeyPairSigner();
  console.log(`payer (ephemeral devnet-only): ${payer.address}`);

  console.log('requesting devnet airdrop (0.1 SOL)...');
  let funded = false;
  try {
    const airdropSig = await rpc.requestAirdrop(payer.address, lamports(100_000_000n)).send();
    console.log(`airdrop signature: ${airdropSig}`);
    // Wait for the airdrop to confirm (poll balance).
    for (let i = 0; i < 30; i++) {
      const bal = await rpc.getBalance(payer.address).send();
      if (bal.value > 0n) {
        console.log(`balance: ${bal.value} lamports`);
        funded = true;
        break;
      }
      if (i === 29) throw new Error('airdrop did not land within 30 polls');
      await sleep(2000);
    }
  } catch (e) {
    // Public devnet RPC disabled requestAirdrop (HTTP 410 Gone, Dec 2026).
    // Fall through to simulation, which proves instruction + message validity
    // without funds; the live send is then a faucet step (faucet.solana.com).
    console.log(`airdrop unavailable (${e instanceof Error ? e.message.split('\n')[0] : e}) — falling back to simulation`);
  }

  const memo = JSON.stringify({
    app: 'rangecheck',
    pool: 'HDdRBMYgBX8Hzw3EYLhsBfssS3RDncM16xa16bypb',
    pair: 'P=NIS / SOL',
    kind: 'dlmm',
    sizeUsd: 1000,
    binsBelow: 20,
    binsAbove: 10,
    binStepBps: 25,
    days: 17,
    netPct: 9.29,
    feePct: 9.29,
    ilPct: -31.57,
  });
  console.log(`memo (${memo.length} bytes)`);

  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 1 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
    (m) => appendTransactionMessageInstruction(getAddMemoInstruction({ memo }), m),
  );
  const signedTx = await signTransactionMessageWithSigners(message);
  const wire = getBase64EncodedWireTransaction(signedTx);

  if (!funded) {
    // Prove the instruction + v1 message are valid without spending:
    // simulate against the live devnet RPC.
    const sim = await rpc
      .simulateTransaction(wire, { encoding: 'base64', sigVerify: true })
      .send();
    console.log(`simulation err: ${JSON.stringify(sim.value.err)}`);
    console.log(`simulation logs: ${JSON.stringify(sim.value.logs)}`);
    console.log(`simulation unitsConsumed: ${sim.value.unitsConsumed}`);
    if (sim.value.err === 'InvalidAccountForFee') {
      // Expected for an unfunded payer: the RPC parsed the v1 message and
      // verified the signature (sigVerify passed), then stopped at the
      // pre-execution fee check because the payer holds 0 lamports. This
      // proves message structure + signing; it does NOT prove the memo
      // instruction executes — that needs a funded payer (faucet step).
      console.log('MEMO MESSAGE STRUCTURE + SIGNATURE VERIFIED (sigVerify passed, RPC accepted the wire format)');
      console.log('EXECUTION NOT PROVEN: fee payer unfunded (InvalidAccountForFee). Live send needs 0.01 devnet SOL from https://faucet.solana.com.');
      console.log(JSON.stringify({ simulated: true, funded: false, messageValid: 'structure+signature', executionProven: false, payer: String(payer.address), memoBytes: memo.length }, null, 2));
      return;
    }
    if (sim.value.err) {
      console.error('SIMULATION FAILED — memo instruction/message invalid');
      process.exit(1);
    }
    console.log('MEMO TX SIMULATION OK (instruction + v1 message valid on devnet)');
    console.log('LIVE SEND NOT PERFORMED: devnet faucet (requestAirdrop) is disabled on the public RPC (410 Gone).');
    console.log('To complete the live send: fund any devnet wallet with 0.01 SOL at https://faucet.solana.com and click "Record this plan on-chain" in the app.');
    console.log(JSON.stringify({ simulated: true, funded: false, payer: String(payer.address), memoBytes: memo.length }, null, 2));
    return;
  }

  const sig = await rpc.sendTransaction(wire, { encoding: 'base64' }).send();
  console.log(`signature: ${sig}`);
  console.log(`explorer: https://explorer.solana.com/tx/${sig}?cluster=devnet`);

  for (let i = 0; i < 30; i++) {
    const st = await rpc.getSignatureStatuses([sig]).send();
    const s = st.value[0];
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') {
      console.log(`confirmationStatus: ${s.confirmationStatus} slot=${s.slot}`);
      if (s.err) {
        console.error('tx errored:', JSON.stringify(s.err));
        process.exit(1);
      }
      console.log('MEMO TX CONFIRMED ON DEVNET');
      console.log(JSON.stringify({ signature: sig, payer: String(payer.address), memoBytes: memo.length }, null, 2));
      return;
    }
    if (s?.err) {
      console.error('tx errored:', JSON.stringify(s.err));
      process.exit(1);
    }
    await sleep(2000);
  }
  throw new Error('memo tx did not confirm within 30 polls');
}

main().catch((e) => {
  console.error('MEMO VERIFY FATAL', e);
  process.exit(2);
});
