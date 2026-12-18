import { crc32 } from 'node:zlib'
export function makeZip(files) {
  const local = [],
    central = []
  let offset = 0
  for (const [file, content] of Object.entries(files)) {
    const n = Buffer.from(file),
      data = Buffer.from(content)
    const l = Buffer.alloc(30),
      c = Buffer.alloc(46)
    l.writeUInt32LE(0x04034b50)
    l.writeUInt16LE(20, 4)
    l.writeUInt16LE(2048, 6)
    l.writeUInt32LE(crc32(data), 14)
    l.writeUInt32LE(data.length, 18)
    l.writeUInt32LE(data.length, 22)
    l.writeUInt16LE(n.length, 26)
    c.writeUInt32LE(0x02014b50)
    c.writeUInt16LE(20, 4)
    l.copy(c, 6, 4, 30)
    c.writeUInt32LE(offset, 42)
    local.push(l, n, data)
    central.push(c, n)
    offset += 30 + n.length + data.length
  }
  const end = Buffer.alloc(22),
    dir = Buffer.concat(central)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(central.length / 2, 8)
  end.writeUInt16LE(central.length / 2, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, dir, end])
}
