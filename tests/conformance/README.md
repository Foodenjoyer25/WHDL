# Conformance

39 VHDL designs, each run through WHDL and compared with native NVC, GHDL and WHDL in Chromium. CI runs all of it on
every push (`conformance` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)).

```sh
build/build-native.sh                       # native NVC from the same patched tree (once)
node tests/conformance/run.mjs              # whdl + nvc + ghdl, whichever are found
node tests/conformance/run.mjs --engines whdl,nvc,ghdl,browser --json out.json
node tests/conformance/run.mjs --only fsm_moore,ram_model -v      # -v: full differences, keep the work directory
```

| Engine | How it runs | What must match |
|---|---|---|
| `whdl` | `@whdl/client/node` with `packages/engine/dist`, as an application runs it | the case's `@expect` status |
| `nvc` | native NVC, with exactly the command lines the client gives the engine (`packages/client/src/commands.js`) | everything: status, end time, every message (text, file, line, column, time, delta), stdout, the VCD |
| `browser` | the same client in headless Chromium, with the browser worker | everything, as for `nvc` |
| `ghdl` | GHDL (mcode), `-fsynopsys`, `--assert-level=error` | status; report and assertion messages from the design (time, severity, line, text); the line of the first error when analysis fails; the history of every signal both dump |

A case is one `.vhd` file whose header says how to run it (`@top`, `@std`, `@stop`, `@expect`, `@generics`, `@file`
to split it into files and libraries) and what not to compare with GHDL, and why. The full list is at the top of
[`run.mjs`](run.mjs). `@ghdl differs` marks a known difference: the case passes while WHDL and GHDL disagree and
fails once they agree, so a fix in NVC gets noticed.

## Cases

| Case | Std | Ends | What it covers | Compared with GHDL |
|---|---|---|---|---|
| `access_types` | 2008 | finished | access types: a linked list built with new, walked, reversed and freed with deallocate; a line (access string) | all |
| `adder_generate` | 2008 | finished | for-generate ripple-carry adder checked against numeric_std over every input pair | all |
| `aliases_attributes` | 2008 | finished | object aliases, slices through aliases, and the array, scalar and type attributes | all |
| `analysis_mixed_logical` | 2008 | error | "a or b and c" without parentheses is illegal VHDL; NVC accepted it until WHDL's vhdl-mixed-logical-ops patch | all |
| `analysis_syntax` | 2008 | error | a missing semicolon | no-lines |
| `analysis_type_mismatch` | 2008 | error | assigning an integer to a std_logic_vector without a conversion | all |
| `analysis_undeclared` | 2008 | error | an undeclared identifier: analysis fails, on the same line in both simulators | all |
| `assert_failure` | 2008 | failure | an assertion of severity failure in a clocked testbench stops the simulation at that time | all |
| `comb_mux` | 2008 | finished | selected and conditional signal assignments, a combinational process, exhaustive self-checking testbench | all |
| `counter_sync` | 2008 | finished | clocked process with synchronous reset and enable; the clock stops, so the run ends with no events left | all |
| `delay_models` | 2008 | finished | inertial delay rejects short pulses, reject ... inertial sets the limit, transport keeps every pulse | all |
| `elab_missing_generic` | 2008 | error | the top-level entity has a generic with no default value and none is given: elaboration fails | skip |
| `elab_unbound_component` | 2008 | finished | a component with no entity to bind to is left open (VHDL allows it): analysis and elaboration succeed, the outputs stay 'U', and both simulators warn | all |
| `file_roundtrip` | 2008 | finished | textio to a file, then reading it back (file_open, endfile, readline, read with a good flag), in the job's directory | all |
| `fsm_mealy_traffic` | 2008 | stopped | Mealy outputs, a timer in the state machine, a free-running clock cut by the stop time | all |
| `fsm_moore` | 2008 | finished | enumerated-state Moore machine (detects 1011, overlapping), two-process style, testbench from a bit string | all |
| `generate_variants` | 2008 | finished | nested for-generate, if-generate with elsif/else and case-generate (VHDL-2008), generics chosen per instance | all |
| `long_run` | 2008 | stopped | a free-running 100 MHz clock, a 16-bit counter and an LFSR for 2 ms (400,000 clock edges): the interpreter's speed | all |
| `math_real` | 2008 | finished | ieee.math_real (sqrt, sin, exp, log2, ceil, uniform); results printed as integers, since the two simulators format reals differently | all |
| `numeric_bit_ops` | 2008 | finished | ieee.numeric_bit on bit_vector: unsigned/signed arithmetic, shifts, rotates, resize, comparison | all |
| `nvc_delayed_initial` | 2008 | finished | the initial value of the implicit signal S'DELAYED(T) | differs |
| `package_library` | 2008 | finished | a package with a body (constants, functions, a procedure, a type) analysed into its own library, then used with library/use clauses | all |
| `protected_types` | 2008 | finished | a protected type as a shared variable, updated by several processes (a scoreboard) | all |
| `ram_model` | 2008 | finished | a synchronous RAM (array signal, read-during-write), initialised from a function, driven by a testbench procedure with signal parameters | all |
| `records_arrays` | 2008 | finished | records, arrays of records, 2-D arrays, aggregates, functions returning composites, record signals | no-waves |
| `recursion` | 2008 | finished | recursive functions (Fibonacci, Ackermann, a recursive bit reversal, 1000 nested calls); the stack limit itself is tested in tests/node and tests/web (about 2,000 nested calls in a browser worker) | all |
| `report_severities` | 2008 | failure | note and warning keep running; an assertion of severity error ends the run (the client's default exit severity) | all |
| `resolution_tristate` | 2008 | finished | several drivers on resolved std_logic: a tri-state bus with Z, conflicts that resolve to X, weak values (L/H) | all |
| `runtime_index_error` | 2008 | failure | an array index out of range at run time ends the run in failure, after the reports before it | no-messages, no-waves |
| `runtime_range_error` | 2008 | failure | a value outside a subtype's range (natural := -1) is a runtime error | no-messages |
| `shift_register` | 2008 | finished | top-level generic set from the command line, a generic shift register with parallel load, slices and concatenation | all |
| `std_env_finish` | 2008 | finished | std.env.finish with a status argument, from inside a procedure | all |
| `std_env_stop` | 2008 | finished | std.env.stop ends a run whose clock would otherwise never stop; status finished | all |
| `synopsys_unsigned` | 2008 | finished | the Synopsys packages std_logic_unsigned and std_logic_arith that old course material still uses (GHDL: -fsynopsys) | all |
| `textio_output` | 2008 | finished | std.textio and ieee textio to the standard output: write, hwrite, justified fields, the 2008 to_string family | all |
| `vhdl2008_syntax` | 2008 | finished | VHDL-2008: process(all), matching operators ?= ?/=, the condition operator ??, case?, conditional and selected assignments in processes, unary reduction operators, to_string, std_logic_vector arithmetic via numeric_std_unsigned | all |
| `vhdl2019_features` | 2019 | finished | VHDL-2019: interface lists ending in a semicolon, conditional analysis directives on TOOL_TYPE, the empty record | skip |
| `vhdl93_configuration` | 1993 | finished | VHDL-93: components, two architectures and a configuration declaration choosing one of them | all |
| `wait_attributes` | 2008 | finished | wait on / until / for with a timeout, delta cycles, and the signal attributes 'event 'active 'last_value 'last_event 'stable 'transaction ('delayed: see nvc_delayed_initial) | all |

## What the comparison found

Results on NVC `2e35844` with WHDL's five patches, GHDL 4.1.0 (Ubuntu) and Playwright 1.63.0's Chromium: **39/39 pass**.
WHDL in Node, native NVC and WHDL in Chromium are identical on every case. Against GHDL:

| Finding | Where | Handling |
|---|---|---|
| A port bound to an element or slice of a signal (`port map (a => v(0))`) was dumped in the VCD under the whole signal's id, with its width and values | NVC bug (VCD writer, `fst_alias_var`); GHDL dumps the 1-bit port | fixed by `build/patches/vcd-port-alias.patch`: such ports are left out of the VCD rather than shown with wrong values (`adder_generate`) |
| `S'DELAYED(T)` before time T has the type's leftmost value (`'0'`, `integer'low`), not S's initial value | NVC bug | `nvc_delayed_initial` (`@ghdl differs`) |
| `v'reverse_range'left` (not legal VHDL-2008: a range is not a prefix) is accepted and gives the wrong bound | NVC accepts invalid VHDL; GHDL accepts it too and gives the intuitive bound | the case uses the legal form |
| A top-level generic with no default and no value | NVC: elaboration error; GHDL runs with the subtype's leftmost value | `elab_missing_generic` (`@ghdl skip`) |
| A missing semicolon | NVC points at the next token (line 7), GHDL at the end of the line where it is missing (line 6) | `analysis_syntax` (`@ghdl no-lines`) |
| Runtime errors (index, range) | same outcome, worded differently | `@ghdl no-messages` |
| Records, 2-D arrays, enumerations, times, characters | GHDL's VCD writer leaves them out | not compared; NVC and Chromium still are |
| VHDL-2019 | Ubuntu's GHDL package has no 2019 libraries | `vhdl2019_features` (`@ghdl skip`) |
| A GHDL warning from `numeric_std` (metavalue in `=` at time 0) | NVC does not print it by default | only messages from the design's own files are compared |

The Chromium leg found that a browser worker allows about **2,000 nested VHDL subprogram calls** (Node: about
14,000, the 4 MB WebAssembly stack). Past that the run now ends in `failure` with
`stack overflow: subprogram calls nested too deeply`, and the next job runs normally (`tests/node`, `tests/web`).
The module is linked with `-sSTACK_OVERFLOW_CHECK=2`: without it, overflowing the WebAssembly stack wrote over the
static data below it before trapping. The check costs no measurable time (`long_run`: 1.2 s either way).

CodeLab's JavaScript simulator is the third engine of the plan's comparison. It is not run here: CodeLab stays out of
WHDL until WHDL is final. `tests/node/codelab.test.mjs` compares WHDL with it when a CodeLab checkout is present.
