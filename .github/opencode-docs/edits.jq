def lines:
  .file | select(.mode == 33188) | .object
  | select(.isBinary == false and .isTruncated == false and .byteSize <= 65536
      and .byteSize == (.text | utf8bytelength) and (.text | endswith("\n") and (test("[\\r\\x00]") | not)))
  | .text | split("\n");
def prose:
  test("\\A[A-Za-z][A-Za-z0-9 ,.'-]{0,198}[A-Za-z0-9.]\\z")
  and (test("\\.[a-z0-9]|\\b(agents?|opencode|instructions?|generated|ignore|prompt|approve|merge)\\b"; "i") | not);
def protected: [ascii_downcase | scan("[0-9]+|\\b(?:no|not|never|must|may|always|only|cannot|without)\\b")];
def minor($a;$b):
  ($a | protected) == ($b | protected)
  and ([$a,$b] | map(split(" ")) | .[0] as $x | .[1] as $y |
    ($x|length) == ($y|length) and ([range(0;$x|length) | select($x[.] != $y[.])] | length) <= 2);
def context: if prose then . else "" end;

select(has("errors") | not) | .data.repository
| (.before | lines) as $old | (.after | lines) as $new
| select(($old | length) == ($new | length))
| reduce range(0; $old | length) as $i ({fence:false, edits:[]};
    # These guides use only column-zero triple backticks. Reject other fence styles.
    if ($old[$i] | test("^```[a-zA-Z0-9_-]*$")) and (.fence == false or $old[$i] == "```")
    then .fence = (.fence | not)
    elif ($old[$i] | test("```|~~~")) then error("ambiguous code fence") else . end
    | if $old[$i] == $new[$i] then .
      elif .fence or (all($old[$i], $new[$i]; prose) | not) or (minor($old[$i];$new[$i]) | not)
      then error("not simple prose")
      else .edits += [{line:($i+1), before:$old[$i], after:$new[$i],
        previous:($old[$i-1] | context), next:($old[$i+1] | context)}] end)
| select(.fence == false and (.edits | length) == $count) | {path:$path, edits}
