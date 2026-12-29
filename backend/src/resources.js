/** Reads CPU and memory. Every maker publishes them in a different place, so each has its own reader. */
const oids = require('./oids');

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const values = (rows) => [...rows.values()].map(Number);
const percent = (used, total) => (total > 0 ? (used / total) * 100 : null);
const EMPTY = { cpu: null, memory: null };

/** The first of these columns that the device has. */
async function firstOf(read, list) {
  for (const oid of list) {
    const rows = await read(oid);
    if (rows.size) return rows;
  }
  return new Map();
}

/** Net-SNMP on Linux and BSD. Memory used for disk cache is given back whenever a program needs it, so it is not counted. */
async function unixMemory(read) {
  const rows = await Promise.all([5, 6, 14, 15].map((n) => read(`${oids.unixMemory}.${n}`)));
  const [total, free, buffers, cached] = rows.map((r) => values(r)[0]);
  if (!total || free === undefined) return null;
  const used = total - free;
  const inUse = used - (buffers || 0) - (cached || 0);
  return percent(inUse > 0 ? inUse : used, total);
}

/** Servers, and any device that follows the standard HOST-RESOURCES-MIB. */
async function standard(read) {
  const unix = await unixMemory(read);
  const [loads, types, names, sizes, used] = await Promise.all([
    read(oids.hrProcessorLoad), ...[2, 3, 5, 6].map((n) => read(`${oids.hrStorage}.${n}`)),
  ]);
  const text = (row) => (names.get(row) || '').toString();
  const ram = [...types].filter(([, type]) => type.toString() === oids.hrStorageRam).map(([row]) => row);
  // Some makers list packet buffers as memory too, so look for the main one by name first.
  const main = ram.find((row) => /^(physical|main|real|management|system) memory|management memory|^ram$/i.test(text(row))) ?? ram[0];
  let inUse = used.get(main);
  const reclaimable = [...names.keys()].filter((row) => /^(memory buffers|cached memory|ram \((buffers|cache)\))$/i.test(text(row)));
  if (reclaimable.length) {
    const unit = await read(`${oids.hrStorage}.4`);
    const cache = reclaimable.reduce((sum, row) => sum + ((used.get(row) || 0) * (unit.get(row) || 1)) / (unit.get(main) || 1), 0);
    if (cache < inUse) inUse -= cache;
  }
  return { cpu: mean(values(loads)), memory: unix ?? percent(inUse, sizes.get(main)) };
}

async function cisco(read) {
  // One-minute averages first: the five-second value jumps whenever the switch answers a poll.
  const cpu = await firstOf(read, [7, 6, 4, 3].map((n) => `${oids.ciscoCpu}.${n}`).concat(oids.ciscoOldCpu1Min, oids.nexusCpu));
  // Only the main pool counts. Others, such as "lsmpi_io", are always nearly full by design.
  const pool = async (table, name, used, free) => {
    const [names, usedRows, freeRows] = await Promise.all([read(`${table}.${name}`), read(`${table}.${used}`), read(`${table}.${free}`)]);
    const main = [...names].find(([, n]) => /^(processor|system memory)$/i.test(n.toString()))?.[0] ?? [...usedRows.keys()][0];
    const number = (v) => (Buffer.isBuffer(v) ? Number(BigInt(`0x${v.toString('hex') || '0'}`)) : v);
    const [u, f] = [number(usedRows.get(main)), number(freeRows.get(main))];
    return u === undefined || f === undefined ? null : percent(u, u + f);
  };
  let memory = await pool(oids.ciscoPool, 2, 5, 6);
  memory ??= await pool(oids.ciscoEnhancedPool, 3, 18, 20);
  if (memory === null) {
    // These 32-bit values are useless on devices that say they overflowed.
    const [usedTooBig, freeTooBig] = await Promise.all([17, 19].map((n) => read(`${oids.ciscoEnhancedPool}.${n}`)));
    if (![...values(usedTooBig), ...values(freeTooBig)].includes(1)) memory = await pool(oids.ciscoEnhancedPool, 3, 7, 8);
  }
  if (memory === null) {
    const [used, free] = await Promise.all([read(`${oids.ciscoCpu}.12`), read(`${oids.ciscoCpu}.13`)]);
    const [u, f] = [values(used)[0], values(free)[0]];
    if (used.size && free.size) memory = percent(u, u + f);
  }
  memory ??= values(await read(oids.nexusMemory))[0] ?? null;
  return { cpu: mean(values(cpu)), memory };
}

async function hp(read) {
  const [cpu, total, used] = await Promise.all([read(oids.hpCpu), read(`${oids.hpMemory}.5`), read(`${oids.hpMemory}.7`)]);
  const row = [...total.keys()][0];
  return { cpu: mean(values(cpu)), memory: percent(used.get(row), total.get(row)) };
}

async function fortinet(read) {
  const [cpu, memory] = await Promise.all([read(`${oids.fortinetSystem}.3`), read(`${oids.fortinetSystem}.4`)]);
  return { cpu: mean(values(cpu)), memory: mean(values(memory)) };
}

async function juniper(read) {
  const [cpu, memory] = await Promise.all([read(`${oids.juniperOperating}.8`), read(`${oids.juniperOperating}.11`)]);
  // Rows starting with 9 are routing engines, the part that runs the device. A row without memory is an empty slot.
  const engines = [...memory].filter(([row, m]) => row.startsWith('9.') && m > 0).map(([row]) => row);
  return { cpu: mean(engines.map((row) => cpu.get(row) ?? 0)), memory: mean(engines.map((row) => memory.get(row))) };
}

async function comware(read) {
  const [cpu, memory] = await Promise.all([read(`${oids.comwareEntity}.6`), read(`${oids.comwareEntity}.8`)]);
  const boards = [...memory].filter(([, m]) => m > 0).map(([row]) => row);
  return { cpu: mean(boards.map((row) => cpu.get(row) ?? 0)), memory: mean(boards.map((row) => memory.get(row))) };
}

// The number after 1.3.6.1.4.1 in a device's sysObjectID says who made it.
const MAKERS = { 9: cisco, 11: hp, 2636: juniper, 12356: fortinet, 25506: comware };
const NAMES = { cisco, hp, aruba: hp, juniper, fortinet, h3c: comware };

async function readResources(read, objectId, vendor) {
  const maker = MAKERS[/^1\.3\.6\.1\.4\.1\.(\d+)/.exec(objectId || '')?.[1]] || NAMES[vendor];
  const result = { ...EMPTY };
  // Take what the maker's own tables have, then fill the gaps from the standard ones.
  for (const reader of [maker, standard]) {
    if (!reader || (result.cpu !== null && result.memory !== null)) continue;
    const found = await reader(read);
    result.cpu ??= found.cpu;
    result.memory ??= found.memory;
  }
  return result;
}

module.exports = { readResources };
