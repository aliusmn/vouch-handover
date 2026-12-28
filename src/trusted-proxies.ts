import { BlockList, isIPv4 } from 'node:net';

const PRIVATE_ADDRESSES = new BlockList();
PRIVATE_ADDRESSES.addSubnet('10.0.0.0', 8);
PRIVATE_ADDRESSES.addSubnet('172.16.0.0', 12);
PRIVATE_ADDRESSES.addSubnet('192.168.0.0', 16);
PRIVATE_ADDRESSES.addSubnet('100.64.0.0', 10);
PRIVATE_ADDRESSES.addSubnet('127.0.0.0', 8);
PRIVATE_ADDRESSES.addAddress('::1', 'ipv6');
PRIVATE_ADDRESSES.addSubnet('fc00::', 7, 'ipv6');

// Decides which addresses in X-Forwarded-For were added by our own proxies. Hop 0 is the machine
// that connects to us. A host's proxy does that from a private address, so a visitor who reaches
// the server directly is not trusted and cannot fake an address.
export function trustProxies(count: number): (address: string, hop: number) => boolean {
  return (address, hop) => hop < count && (hop > 0 || isPrivate(address));
}

function isPrivate(address: string): boolean {
  const plain = address.replace(/^::ffff:/i, '');
  return PRIVATE_ADDRESSES.check(plain, isIPv4(plain) ? 'ipv4' : 'ipv6');
}
