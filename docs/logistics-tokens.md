# Logistics tokens

Both contracts use OpenZeppelin Contracts v5.4.0, pinned in `contracts/lib/openzeppelin-contracts`. Initialize it with `git submodule update --init` from the repository root.

## Container NFT (ERC-721)

Deploy `ContainerRegistry` as described in [Register a container](../README.md#register-a-container). The registrar's existing `register` transaction mints one PLC NFT to the registered owner. Its token ID is the unsigned integer representation of the same 32-byte equipment ID used by the API. The metadata URI contains the equipment ID and current operational status. The existing registry events and finalized app timeline retain the custody history.

Standard ERC-721 transfers, including transfers by an approved operator, change the registered owner and appear in the finalized timeline. Custody still requires separate signatures from the current and incoming custodians. NFT approval grants authority to transfer the token; holds, pickup authorization and retirement still require the registered owner. A retired container retains its NFT and history, with transfers disabled.

An earlier deployment of `ContainerRegistry` keeps its existing history and does not mint NFTs. For the token demo, deploy the new registry at a new address and register demo containers there. The app indexes one registry per instance and scopes existing operational data to its original registry; changing the configured address does not migrate the old records.

## Logistics credits (ERC-20)

Deploy one `LogisticsCredits` contract for the organizations sharing the chain. From the dev shell:

```sh
forge create --root contracts --rpc-url "$ETH_RPC_URL" --broadcast --interactive \
  src/LogisticsCredits.sol:LogisticsCredits
```

Set `credits` to the deployed address, `organization` to the approved organization wallet and `contributor` to the reward recipient. Use the deployer for issuer enrollment, the organization for rewards, and the recipient for redemption.

```sh
cast send --rpc-url "$ETH_RPC_URL" --interactive "$credits" \
  'setIssuer(address,bool)' "$organization" true

reward_ref=$(cast format-bytes32-string 'gate-report-1')
cast send --rpc-url "$ETH_RPC_URL" --interactive "$credits" \
  'reward(address,uint256,bytes32)' "$contributor" 2000000000000000000 "$reward_ref"

access_ref=$(cast format-bytes32-string 'access-request-1')
cast send --rpc-url "$ETH_RPC_URL" --interactive "$credits" \
  'redeem(uint8,bytes32)' 1 "$access_ref"

cast call --rpc-url "$ETH_RPC_URL" "$credits" \
  'entitlements(address,bytes32)(uint8)' "$contributor" "$access_ref"
```

An approved issuer can reward a contribution once per issuer and reference. The credits use 18 decimals and standard ERC-20 transfers and allowances. A wallet burns one credit to record either tracking access (`1`) or a logistics authorization (`2`) against a reference. A wallet can redeem a given reference once, and partners can check the resulting entitlement on-chain. Use opaque references rather than personal or document information.

For browser use, set `LOGISTICS_CREDITS_ADDRESS` to the contract address in the host `.env` and run `docker compose up -d web`. The Vite build setting is `VITE_LOGISTICS_CREDITS`. Verify the address and use the same deployment network as the registry. Open a container and select **Credits**. The browser uses the equipment ID as the reference, offers a 1 PLCR reward and either redemption, and reads the current wallet's balance and entitlement at the latest EVM block. The panel reports mining separately from registry finality. The browser checks the wallet chain ID against the API's configured RPC before submitting.

Organizations still provision employees and enforce app permissions locally. A redeemed entitlement is available for an organization to verify when handling a request; it does not change app login, custody, holds or pickup authority.
