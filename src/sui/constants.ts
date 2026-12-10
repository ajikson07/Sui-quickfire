export const SUI_TESTNET_NETWORK = 'testnet' as const;
export const SUI_TESTNET_GRPC_URL = 'https://fullnode.testnet.sui.io:443';
export const SUI_TESTNET_GRAPHQL_URL = 'https://graphql.testnet.sui.io/graphql';

export const SUI_TESTNET_PACKAGE_ID =
  '0x3ba1f51930a76edad480dc0aca9b27d214240587db41369f22a1b4e9a3841088';
export const SUI_TESTNET_GAME_CONFIG_ID =
  '0x364956a5224a7265f4b5c00e782ec33322e6a88d46dd38abc3eddb7280d516d3';
export const SUI_TESTNET_LEADERBOARD_ID =
  '0x3d9f580215e1e4b9c13d4c28f35bb851dd48ebe7afaae4d27242da1295856e0f';
export const SUI_CLOCK_ID =
  '0x0000000000000000000000000000000000000000000000000000000000000006';

export function shortenSuiAddress(address: string, head = 4, tail = 8): string {
  if (!address) return '';
  if (address.length <= head + tail + 3) return address;
  return `${address.slice(0, head + 2)}...${address.slice(-tail)}`;
}

export function getSuiTestnetTxUrl(digest: string): string {
  return `https://suiscan.xyz/testnet/tx/${encodeURIComponent(digest)}`;
}

export function getSuiTestnetObjectUrl(objectId: string): string {
  return `https://suiscan.xyz/testnet/object/${encodeURIComponent(objectId)}`;
}

export function getSuiTestnetAccountUrl(address: string): string {
  return `https://suiscan.xyz/testnet/account/${encodeURIComponent(address)}`;
}
