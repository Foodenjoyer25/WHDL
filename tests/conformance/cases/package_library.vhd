-- @top tb
-- @why a package with a body (constants, functions, a procedure, a type) analysed into its own library, then used with library/use clauses
-- @file util_pkg.vhd mathlib
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
package util is
  constant BUS_WIDTH : positive := 8;
  subtype word_t is std_logic_vector(BUS_WIDTH - 1 downto 0);
  function parity(v : std_logic_vector) return std_logic;
  function clog2(n : positive) return natural;
  procedure saturate(variable x : inout integer; constant lo, hi : in integer);
end package;
package body util is
  function parity(v : std_logic_vector) return std_logic is
    variable p : std_logic := '0';
  begin
    for i in v'range loop p := p xor v(i); end loop;
    return p;
  end;
  function clog2(n : positive) return natural is
    variable r : natural := 0;
    variable v : natural := 1;
  begin
    while v < n loop v := v * 2; r := r + 1; end loop;
    return r;
  end;
  procedure saturate(variable x : inout integer; constant lo, hi : in integer) is
  begin
    if x < lo then x := lo; elsif x > hi then x := hi; end if;
  end;
end package body;
-- @file tb.vhd
library ieee; use ieee.std_logic_1164.all;
library mathlib; use mathlib.util.all;
entity tb is end;
architecture sim of tb is
  signal w : word_t := x"A5";
  signal p : std_logic;
begin
  p <= parity(w);
  process
    variable x : integer;
  begin
    wait for 1 ns;
    report "parity(A5) = " & std_logic'image(p);
    w <= x"A4"; wait for 1 ns;
    report "parity(A4) = " & std_logic'image(p);
    for n in 1 to 9 loop report "clog2(" & integer'image(n) & ") = " & integer'image(clog2(n)); end loop;
    x := 300; saturate(x, 0, 255); report "saturate(300) = " & integer'image(x);
    x := -4; saturate(x, 0, 255); report "saturate(-4) = " & integer'image(x);
    wait;
  end process;
end;
