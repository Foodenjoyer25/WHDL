# Reports filed with NVC (github.com/nickg/nvc)

Four new issues and one comment on an existing issue, all posted on 2026-12-22:

| Report | Posted as | Date |
|---|---|---|
| Issue 1: `a or b and c` is accepted | [#1801](https://github.com/nickg/nvc/issues/1801) | 2026-12-22 |
| Issue 2: `--format=vcd` fails when the design has no signals | [#1802](https://github.com/nickg/nvc/issues/1802) | 2026-12-22 |
| Issue 3: `S'DELAYED(T)` starts at the type's leftmost value | [#1803](https://github.com/nickg/nvc/issues/1803) | 2026-12-22 |
| Issue 4: `X'REVERSE_RANGE'LEFT` loses the reversal | [#1804](https://github.com/nickg/nvc/issues/1804) | 2026-12-22 |
| Comment: a port bound to one bit is dumped as the whole vector | [comment on #1340](https://github.com/nickg/nvc/issues/1340#issuecomment-7970173386) | 2026-12-22 |

The texts below are the drafts. The posted versions differ in three ways: each ends with a line giving the NVC commit
and saying that an AI assistant helped, the lines of each paragraph are joined, and the diff in issue 1 also shows the
unchanged lines that build the expression.

Each was reproduced on unpatched NVC master (`nvc 1.24-devel (2e35844)`, Linux x86-64), built both with LLVM 18.1.3
(NVC's default) and interpreter-only, with the same results, and compared with GHDL 4.1.0. The reproducers were run
again on 2026-12-22, just before posting (interpreter-only; master was still `2e35844`). Searched NVC's issues first
(2026-12-17): the port bug is already #1340 (open), so it gets a comment; nothing was found for the other three (#637
has the same error message as issue 2 but is a different cause: Windows UCRT, fixed in 2024). Issue 4 was added on
2026-12-22, reproduced the same way and searched for the same day: no issue mentions it (the only hit for
`reverse_range`, #1390, is about VHDL-2019 extended ranges).

Nothing in the posted texts mentions WHDL.

---

## Issue 1

**Posted:** [#1801](https://github.com/nickg/nvc/issues/1801), 2026-12-22

**Title:** `a or b and c` is accepted: logical operators should not mix without parentheses

**Body:**

VHDL does not allow different logical operators in one expression without parentheses (LRM 08 §9.1: a
`logical_expression` is `relation { and relation }` or `relation { or relation }`, and so on, one operator per
expression). NVC accepts the mix and evaluates it left to right, so `a or b and c` silently means
`(a or b) and c`. Someone who meant `a or (b and c)`, as the precedence rules of most programming languages would
suggest, gets different logic and no message.

```vhdl
entity mix is
end entity;

architecture test of mix is
    signal a, b, c, y : bit;
begin
    y <= a or b and c;          -- not legal VHDL (LRM 08 9.1): needs parentheses
end architecture;
```

```
$ nvc --std=2008 -a mix.vhd
$ echo $?
0
```

The same with `--std=1993` and `--std=2019`. GHDL rejects it:

```
mix.vhd:7:17:error: only one type of logical operators may be used to combine relation
```

With `a = '1'`, `b = c = '0'`, NVC gives `a or b and c = '0'`, which is `(a or b) and c`.

The same applies to `a and b nand c`, `a xor b xnor c`, etc. A repeated operator stays legal (`a and b and c`),
as do `nand` and `nor` on their own (`a nand b`, but not `a nand b nand c`, which NVC already rejects).

A possible fix, in `p_expression_with_head` (`src/parse.c`): remember the first logical operator and report an error
when a different one follows:

```diff
@@ static tree_t p_expression_with_head(tree_t head)
+   int first_op = -1;
 ...
-      else if (tok == tNOR || tok == tNAND) {
-         tree_t new = tree_new(T_FCALL);
-         tree_set_ident(new, p_logical_operator());
-         binary_op(new, expr, p_relation);
-         expr = new;
-         break;
-      }
-      else if (tok == tAND || tok == tOR || tok == tXOR || tok == tXNOR) {
+      else if (tok == tNOR || tok == tNAND || tok == tAND || tok == tOR
+               || tok == tXOR || tok == tXNOR) {
+         // All the logical operators in an expression must be the same
+         // (LRM 08 section 9.1): "a or b and c" needs parentheses
+         if (first_op == -1)
+            first_op = tok;
+         else if (tok != first_op)
+            parse_error(&state.last_loc, "logical operators \"%s\" and \"%s\" "
+                        "cannot be mixed without parentheses",
+                        token_str(first_op), token_str(tok));
+
+         if (tok == tNOR || tok == tNAND)
+            break;
 ...
```

I have this with a test in `test/test_parse.c` (`test/parse/logical_mix.vhd`) and can open a pull request if that
is useful.

---

## Issue 2

**Posted:** [#1802](https://github.com/nickg/nvc/issues/1802), 2026-12-22

**Title:** `--format=vcd` fails with "fstReaderOpen failed for temporary FST file" when the design has no signals

**Body:**

A design without signals (a testbench that only uses `report`, say) cannot be dumped to VCD: the run ends with a
fatal error and the VCD file is empty.

```vhdl
entity nosig is
end entity;

architecture test of nosig is
begin
    process is
    begin
        report "hello";
        wait;
    end process;
end architecture;
```

```
$ nvc --std=2008 -a nosig.vhd -e nosig -r --wave=nosig.vcd --format=vcd
** Note: 0ms+0: hello
   Process :nosig:_p0 at nosig.vhd:6
** Fatal: 0ms+0: fstReaderOpen failed for temporary FST file
$ echo $?
1
$ wc -c nosig.vcd
0 nosig.vcd
```

Expected: exit status 0 and a VCD with a header and no variables. This matters for tools that always ask for a
waveform: the run is reported as failed although the simulation was fine.

The cause seems to be in `fst_close` (`src/rt/wave.c`): the VCD is made by reading back the temporary FST file, and
`fstReaderOpen` fails on an FST file that has no variables. (Not the same as #637, which was Windows-only.) A
possible fix: when nothing was dumped, write the VCD header directly instead of converting:

```diff
@@ static void fst_close(rt_model_t *m, void *arg)
    fstWriterEmitTimeChange(wd->fst_ctx, model_now(m, NULL));
    fstWriterClose(wd->fst_ctx);

-   if (wd->vcdfile) {
+   if (wd->vcdfile && wd->dumped.count == 0) {
+      // Nothing was dumped: an FST file without variables cannot be
+      // read back, so write an empty VCD file directly
+      fprintf(wd->vcdfile, "$timescale\n\t1fs\n$end\n$enddefinitions $end\n");
+   }
+   else if (wd->vcdfile) {
       void *xc = fstReaderOpen(wd->tmpfst);
       if (xc == NULL)
          fatal("fstReaderOpen failed for temporary FST file");
@@
       fstReaderIterBlocks(xc, NULL, NULL, wd->vcdfile);

       fstReaderClose(xc);
+   }
+
+   if (wd->vcdfile) {
       fclose(wd->vcdfile);
       wd->vcdfile = NULL;
```

Happy to open a pull request.

---

## Comment on #1340 ("Wrong signal in FST file")

**Posted:** [comment on #1340](https://github.com/nickg/nvc/issues/1340#issuecomment-7970173386), 2026-12-22

**Body:**

Another reproducer for this, in case it helps: VCD as well as FST, with a single bit of a vector on an input port.

```vhdl
entity child is
    port (i : in bit; o : out bit);
end entity;

architecture rtl of child is
begin
    o <= i;
end architecture;

entity top is
end entity;

architecture test of top is
    signal v : bit_vector(3 downto 0) := "0000";
    signal y : bit;
begin
    u : entity work.child port map (i => v(0), o => y);

    process is
    begin
        wait for 1 ns;
        v <= "1110";      -- v(0) stays '0'
        wait for 1 ns;
        v <= "0001";      -- v(0) becomes '1'
        wait;
    end process;
end architecture;
```

```
$ nvc --std=2008 -a port.vhd -e top -r --wave=top.vcd --format=vcd
$ grep '$var' top.vcd
$var logic 4 ! v[3:0] $end
$var logic 1 " y $end
$var logic 4 ! i $end
$var logic 1 # o $end
```

`i` is 1 bit wide but is dumped as 4 bits, with the same id as `v`, so at 1 ns it shows `1110` while `i` is `'0'`.
With `-e --no-collapse` it is 1 bit, as in GHDL.

As far as I can tell the cause is `fst_alias_var` (`src/rt/wave.c`): a collapsed port is written as an alias of the
outer signal, sharing its handle, without checking that the port is the whole signal. As a stopgap, I check that the
port's offset in the signal is 0 and that its array-ness and length match the outer signal's, and leave the port out
of the dump otherwise. That avoids the wrong values, but the port then does not appear at all; dumping it as its own
variable would be the real fix.

```diff
@@ fst_alias_var
    if (data->count != 1)
       return;   // Cannot handle for now

+   // The alias shares the primary signal's handle, so it must be the whole
+   // signal: a port bound to an element or a slice would show the values of
+   // the entire signal. Leave such ports out instead.
+   uint32_t offset = 0;
+   (void)find_signal(scope, d, &offset);
+   if (offset != 0)
+      return;
+
    type_t type = tree_type(d);
+   type_t stype = tree_type(s->where);
+   if (type_is_array(type) != type_is_array(stype))
+      return;
 ...
       fst_get_array_range(wd, type, scope, d, 0,
                           &left, &right, &dir, &length);

+      int64_t sleft, sright, slength;
+      range_kind_t sdir;
+      fst_get_array_range(wd, stype, s->parent, s->where, 0,
+                          &sleft, &sright, &sdir, &slength);
+      if (length != slength)
+         return;
+
```

---

## Issue 3

**Posted:** [#1803](https://github.com/nickg/nvc/issues/1803), 2026-12-22

**Title:** `S'DELAYED(T)` starts at the type's leftmost value instead of S's initial value

**Body:**

Before time T, `S'DELAYED(T)` should hold the initial value of S: at initialization, the implicit signal
`S'DELAYED(T)` takes the initial value of its prefix (the initialization rules of the simulation cycle: §14.7.5 in
VHDL-2008, §12.6.4 in VHDL-93). NVC gives it the type's leftmost value instead.

```vhdl
entity delayed is
end entity;

architecture test of delayed is
    signal s : bit := '1';
    signal n : integer := 42;
begin
    process is
    begin
        wait for 1 ns;
        -- before 10 ns, S'DELAYED(10 ns) should still hold S's initial value
        report "s'delayed = " & bit'image(s'delayed(10 ns))
            & ", n'delayed = " & integer'image(n'delayed(10 ns));
        wait;
    end process;
end architecture;
```

```
$ nvc --std=2008 -a delayed.vhd -e delayed -r
** Note: 1ns+0: s'delayed = '0', n'delayed = -2147483648
```

Expected (GHDL 4.1):

```
delayed.vhd:12:9:@1ns:(report note): s'delayed = '1', n'delayed = 42
```

The cause looks like the `IMPLICIT_DELAYED` case in `src/lower.c`, which initialises the implicit signal with
`lower_default_value(parent, type, VCODE_INVALID_REG)`, the type's default, rather than with the prefix's initial
value.

---

## Issue 4

**Posted:** [#1804](https://github.com/nickg/nvc/issues/1804), 2026-12-22

**Title:** `X'REVERSE_RANGE'LEFT` gives `X'LEFT`: the reversal is lost when an attribute is applied to `'REVERSE_RANGE`

**Body:**

NVC accepts an attribute applied to `'REVERSE_RANGE` (`sem.c` allows `'RANGE` and `'REVERSE_RANGE` as the prefix of
`'LEFT`, `'RIGHT`, `'ASCENDING`…), but it evaluates `X'REVERSE_RANGE'LEFT` as if it were `X'RANGE'LEFT`. For
`v : bit_vector(7 downto 0)`, `v'reverse_range` is `0 to 7`, so its `'left` should be 0, its `'right` 7 and its
`'ascending` true.

```vhdl
entity reverse is
end entity;

architecture test of reverse is
begin
    process is
        variable v : bit_vector(7 downto 0);
    begin
        -- v'reverse_range is 0 to 7
        report "left = " & integer'image(v'reverse_range'left)
            & ", right = " & integer'image(v'reverse_range'right)
            & ", ascending = " & boolean'image(v'reverse_range'ascending);
        wait;
    end process;
end architecture;
```

```
$ nvc --std=2008 -a reverse.vhd -e reverse -r
** Note: 0ms+0: left = 7, right = 0, ascending = false
```

Expected (GHDL 4.1, with `--std=08` and `--std=93`):

```
reverse.vhd:10:9:@0ms:(report note): left = 0, right = 7, ascending = true
```

Same result with `--std=1993`, with or without LLVM. `'LOW`, `'HIGH` and `'LENGTH` are not affected, since they do
not depend on the direction.

The cause looks like the `ATTR_LEFT` … `ATTR_ASCENDING` case of `simp.c`, which rewrites `X'RANGE(n)'LEFT` to
`X'LEFT(n)` and does the same for `ATTR_REVERSE_RANGE`. For a reversed range the rewrite would need to swap `'LEFT`
and `'RIGHT` and negate `'ASCENDING` (or not apply to `'REVERSE_RANGE`).
