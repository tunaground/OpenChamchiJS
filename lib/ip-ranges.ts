import { BlockList, isIP } from "net";

export interface IpRange {
  address: string;
  prefix: number;
  family: "ipv4" | "ipv6";
}

export interface ParsedIpRanges {
  ranges: IpRange[];
  /** 1-based line numbers that could not be read as an IP or CIDR */
  invalidLines: number[];
}

function parseLine(line: string): IpRange | null {
  const parts = line.split("/");
  if (parts.length > 2) return null;

  const [address, prefixText] = parts;
  const version = isIP(address);
  if (version === 0) return null;

  const family = version === 4 ? "ipv4" : "ipv6";
  const maxPrefix = version === 4 ? 32 : 128;
  if (prefixText === undefined) {
    return { address, prefix: maxPrefix, family };
  }

  if (!/^\d{1,3}$/.test(prefixText)) return null;
  const prefix = Number(prefixText);
  if (prefix > maxPrefix) return null;

  return { address, prefix, family };
}

/**
 * One IP or CIDR per line. Text after `#` is a comment; blank lines are skipped.
 */
export function parseIpRanges(text: string): ParsedIpRanges {
  const ranges: IpRange[] = [];
  const invalidLines: number[] = [];

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.split("#")[0].trim();
    if (!line) return;

    const range = parseLine(line);
    if (range) {
      ranges.push(range);
    } else {
      invalidLines.push(index + 1);
    }
  });

  return { ranges, invalidLines };
}

// The list is read on every post, so keep the compiled form of the last text.
let compiled: { text: string; list: BlockList } | null = null;

function getBlockList(text: string): BlockList {
  if (compiled?.text === text) return compiled.list;

  const list = new BlockList();
  for (const range of parseIpRanges(text).ranges) {
    list.addSubnet(range.address, range.prefix, range.family);
  }
  compiled = { text, list };
  return list;
}

// Proxies hand addresses over in several shapes: "[2001:db8::1]",
// "[2001:db8::1]:443", "1.2.3.4:5555", "fe80::1%eth0".
function normalizeAddress(ip: string): string {
  let address = ip.trim();

  const bracketed = address.match(/^\[([^\]]*)\](?::\d+)?$/);
  if (bracketed) {
    address = bracketed[1];
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(address)) {
    address = address.slice(0, address.lastIndexOf(":"));
  }

  return address.split("%")[0];
}

/**
 * Whether `ip` falls in any range of `text`. An address that cannot be read
 * (unknown, malformed) is in no range.
 */
export function isIpInRanges(ip: string, text: string): boolean {
  if (!text.trim()) return false;

  const address = normalizeAddress(ip);
  const version = isIP(address);
  if (version === 0) return false;

  return getBlockList(text).check(address, version === 4 ? "ipv4" : "ipv6");
}
