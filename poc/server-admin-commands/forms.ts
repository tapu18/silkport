// #389: サーバーの管理と開発のための命令。台帳の形ごとに代表の入力を1つずつ置く（引数の値は架空）。
/** Java の関数が持つ権限（既定の function-permission-level=2）で使えない命令（実測は results.java.json の functions）。 */
export const privileged = [
  "ban Probe", "ban Probe reason", "ban-ip 127.0.0.9", "ban-ip 127.0.0.9 reason", "banlist", "banlist ips", "banlist players",
  "pardon Probe", "pardon-ip 127.0.0.9", "op Probe", "deop Probe", "kick Probe", "kick Probe reason",
  "whitelist add Probe", "whitelist list", "whitelist off", "whitelist on", "whitelist reload", "whitelist remove Probe",
  "save-all", "save-all flush", "save-off", "save-on", "stop", "publish", "publish true", "publish true 25566", "unpublish",
  "setidletimeout 0", "transfer localhost", "transfer localhost 25566", "transfer localhost 25566 Probe",
  "jfr start", "jfr stop", "perf start", "perf stop", "debug start", "debug stop", "debug function a:marker",
  'datapack create made "made"',
];
/** 関数とコマンドブロックでも使える命令。 */
export const open = [
  "list", "list uuids", "help", "help list", "seed", "version", "reload",
  "fetchprofile name Probe", "fetchprofile id 00000000-0000-0000-0000-000000000001", "fetchprofile entity @e[limit=1]",
  "datapack list", "datapack list available", "datapack list enabled", 'datapack disable "file/extra"', 'datapack enable "file/extra"',
  'datapack enable "file/extra" first', 'datapack enable "file/extra" last', 'datapack enable "file/extra" before vanilla', 'datapack enable "file/extra" after vanilla',
  "test clearall", "test clearall 10", "test clearthat", "test clearthese", "test create a:made", "test create a:made 3", "test create a:made 3 3 3",
  "test locate *", "test pos", "test pos v", "test resetclosest", "test resetthat", "test resetthese",
  "test run *", "test run * 1", "test run * 1 true", "test run * 1 true 0", "test run * 1 true 0 1",
  "test runclosest", "test runclosest 1", "test runclosest 1 true", "test runfailed", "test runfailed 1", "test runfailed 1 true", "test runfailed 1 true 0", "test runfailed 1 true 0 1",
  "test runfailed true", "test runfailed true 1", "test runfailed true 1 true", "test runfailed true 1 true 0", "test runfailed true 1 true 0 1",
  "test runmultiple *", "test runmultiple * 1", "test runthat", "test runthat 1", "test runthat 1 true", "test runthese", "test runthese 1", "test runthese 1 true",
  "test stop", "test verify *",
];
/** 誰も選ばない条件の下に置き、構文だけを確かめる。 */
export const guarded = (command: string): string => `execute if entity @e[tag=absent] run ${command}`;
