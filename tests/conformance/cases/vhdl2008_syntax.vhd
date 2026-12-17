-- @top tb
-- @why VHDL-2008: process(all), matching operators ?= ?/=, the condition operator ??, case?, conditional and selected
-- @why assignments in processes, unary reduction operators, to_string, std_logic_vector arithmetic via numeric_std_unsigned
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std_unsigned.all;
entity dec is port (v : in std_logic_vector(3 downto 0); kind : out string(1 to 4); odd, any : out std_logic); end;
architecture rtl of dec is
begin
  process (all) begin
    case? v is
      when "1---" => kind <= "high";
      when "01--" => kind <= "mid ";
      when "0000" => kind <= "zero";
      when others => kind <= "low ";
    end case?;
    odd <= xor v;
    any <= or v;
  end process;
end;

library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std_unsigned.all;
entity tb is end;
architecture sim of tb is
  signal v : std_logic_vector(3 downto 0) := "0000";
  signal kind : string(1 to 4);
  signal odd, any, m : std_logic;
begin
  dut : entity work.dec port map (v, kind, odd, any);
  m <= v(3 downto 2) ?= "01";
  process
    variable n : natural;
  begin
    for i in 0 to 15 loop
      v <= to_slv(i, 4);
      wait for 5 ns;
      if ?? m then report to_string(v) & " is 01--"; end if;
      n := 1 when odd = '1' else 0;
      report to_string(v) & " " & kind & " odd=" & to_string(n) & " any=" & to_string(any) & " v+3=" & to_string(v + 3);
    end loop;
    wait;
  end process;
end;
