import { parseIpRanges, isIpInRanges } from "@/lib/ip-ranges";

describe("parseIpRanges", () => {
  it("parses cidr lines, single ips, comments and blank lines", () => {
    const text =
      "39.7.0.0/16 # SKT\n\n# 주석만 있는 줄\n  1.2.3.4  \r\n2001:2d8::/32\n2001:db8::1";
    expect(parseIpRanges(text)).toEqual({
      ranges: [
        { address: "39.7.0.0", prefix: 16, family: "ipv4" },
        { address: "1.2.3.4", prefix: 32, family: "ipv4" },
        { address: "2001:2d8::", prefix: 32, family: "ipv6" },
        { address: "2001:db8::1", prefix: 128, family: "ipv6" },
      ],
      invalidLines: [],
    });
  });

  it("reports invalid lines by 1-based line number", () => {
    const text =
      "39.7.0.0/16\nnot-an-ip\n1.2.3.4/33\n2001:db8::/129\n1.2.3.4/\n1.2.3.4/8/8";
    expect(parseIpRanges(text).invalidLines).toEqual([2, 3, 4, 5, 6]);
  });

  it("returns nothing for empty text", () => {
    expect(parseIpRanges("")).toEqual({ ranges: [], invalidLines: [] });
  });
});

describe("isIpInRanges", () => {
  const text = "39.7.0.0/16\n2001:2d8::/32\n203.0.113.5";

  it.each([
    ["39.7.28.1", true],
    ["39.8.0.1", false],
    ["203.0.113.5", true],
    ["203.0.113.6", false],
    ["2001:2d8:1234::1", true],
    ["2001:2d9::1", false],
    ["::ffff:39.7.28.1", true],
    ["[2001:2d8::1]", true],
    ["2001:2d8::1%eth0", true],
    ["39.7.28.1:5555", true],
    ["[2001:2d8::1]:443", true],
    ["39.8.0.1:5555", false],
    ["unknown", false],
    ["", false],
  ])("%s -> %s", (ip, expected) => {
    expect(isIpInRanges(ip, text)).toBe(expected);
  });

  it("matches nothing when the list is empty", () => {
    expect(isIpInRanges("39.7.28.1", "")).toBe(false);
  });

  it("ignores invalid lines and still matches valid ones", () => {
    expect(isIpInRanges("39.7.28.1", "garbage\n39.7.0.0/16")).toBe(true);
  });
});
