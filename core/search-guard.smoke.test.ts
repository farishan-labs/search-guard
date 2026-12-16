import { segmentIsRecursive, hasIndirectionOrTraversal, heavyRisk, detectBroad, isBroadRoot } from "./search-guard.ts";

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error("FAIL: " + msg);
}

// git ls-tree -r must NOT be treated as recursive ls/grep
assert(!segmentIsRecursive("git ls-tree -r --name-only origin/main"), "git ls-tree -r should not be recursive");
// real ls -R is recursive
assert(segmentIsRecursive("ls -R /tmp"), "ls -R should be recursive");
// grep -r is recursive
assert(segmentIsRecursive("grep -r foo ."), "grep -r should be recursive");
// $HOME is not indirection
assert(!hasIndirectionOrTraversal('grep -rl "x" "$HOME/.agents"'), "$HOME should not be indirection");
// $(...) is indirection
assert(hasIndirectionOrTraversal('ls $(pwd)'), "$(…) should be indirection");
// maxdepth-bounded find is not heavy
assert(!heavyRisk("find . -maxdepth 2 -name '*.ts'"), "maxdepth find should not be heavy");
// rg without -u is not heavy
assert(!heavyRisk("rg foo ."), "rg should not be heavy");
// rg targeting node_modules explicitly is heavy
assert(heavyRisk("rg foo node_modules/"), "rg into node_modules should be heavy");



// escaped dollar in a quoted grep pattern is NOT indirection
assert(!hasIndirectionOrTraversal("grep -n '\\$XXX' index.html"), "escaped $ in grep pattern should not be indirection");
// rg excluding node_modules via downstream filter or glob is not heavy
assert(!heavyRisk("rg foo . | grep -v node_modules"), "rg with downstream node_modules filter should not be heavy");
assert(!heavyRisk("rg foo . --glob '!**/node_modules/**'"), "rg excluding node_modules via glob should not be heavy");
// rg targeting dist (a heavy dir) is still heavy
assert(heavyRisk("rg foo dist"), "rg into dist should be heavy");

console.log("all smoke tests passed");