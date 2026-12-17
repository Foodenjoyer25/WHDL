-- @top tb
-- @why std.textio and ieee textio to the standard output: write, hwrite, justified fields, the 2008 to_string family
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
use std.textio.all;
entity tb is end;
architecture sim of tb is
begin
  process
    variable l : line;
    variable v : std_logic_vector(11 downto 0) := x"3C5";
  begin
    write(l, string'("hello from textio"));
    writeline(output, l);
    for i in 0 to 4 loop
      write(l, i, right, 3); write(l, string'(" | ")); write(l, i * i, left, 4); write(l, string'("|"));
      writeline(output, l);
    end loop;
    write(l, v); write(l, string'(" = x")); hwrite(l, v); write(l, string'(" = o")); owrite(l, v);
    writeline(output, l);
    write(l, to_hstring(unsigned(v)) & " " & to_ostring(v) & " " & to_string(to_integer(unsigned(v))));
    writeline(output, l);
    write(l, boolean'image(true) & " " & character'image('q') & " " & integer'image(-42));
    writeline(output, l);
    report "lines written";
    wait;
  end process;
end;
