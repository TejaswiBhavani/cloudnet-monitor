const E = '1.3.6.1.4.1';

module.exports = {
  sysDescr: '1.3.6.1.2.1.1.1',
  sysObjectId: '1.3.6.1.2.1.1.2',
  sysUpTime: '1.3.6.1.2.1.1.3',
  sysName: '1.3.6.1.2.1.1.5',
  ifTable: '1.3.6.1.2.1.2.2.1', // IF-MIB
  ifXTable: '1.3.6.1.2.1.31.1.1.1', // IF-MIB, 64-bit counters
  hrProcessorLoad: '1.3.6.1.2.1.25.3.3.1.2', // HOST-RESOURCES-MIB
  hrStorage: '1.3.6.1.2.1.25.2.3.1',
  hrStorageRam: '1.3.6.1.2.1.25.2.1.2',
  unixMemory: `${E}.2021.4`, // UCD-SNMP-MIB, from the Net-SNMP agent on Linux and BSD
  ciscoCpu: `${E}.9.9.109.1.1.1.1`, // CISCO-PROCESS-MIB
  ciscoCpu5Sec: `${E}.9.9.109.1.1.1.1.6`,
  ciscoOldCpu1Min: `${E}.9.2.1.57`, // OLD-CISCO-CPU-MIB, for devices from before 2003
  ciscoPool: `${E}.9.9.48.1.1.1`, // CISCO-MEMORY-POOL-MIB
  ciscoMemoryUsed: `${E}.9.9.48.1.1.1.5`,
  ciscoMemoryFree: `${E}.9.9.48.1.1.1.6`,
  ciscoEnhancedPool: `${E}.9.9.221.1.1.1.1`, // CISCO-ENHANCED-MEMPOOL-MIB
  nexusCpu: `${E}.9.9.305.1.1.1`, // CISCO-SYSTEM-EXT-MIB
  nexusMemory: `${E}.9.9.305.1.1.2`,
  hpCpu: `${E}.11.2.14.11.5.1.9.6.1`, // STATISTICS-MIB
  hpMemory: `${E}.11.2.14.11.5.1.1.2.1.1.1`, // NETSWITCH-MIB
  fortinetSystem: `${E}.12356.101.4.1`, // FORTINET-FORTIGATE-MIB
  juniperOperating: `${E}.2636.3.1.13.1`, // JUNIPER-MIB
  comwareEntity: `${E}.25506.2.6.1.1.1.1`, // HH3C-ENTITY-EXT-MIB
};
