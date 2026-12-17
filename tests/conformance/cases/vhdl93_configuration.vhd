-- @top cfg_tb
-- @std 1993
-- @why VHDL-93: components, two architectures and a configuration declaration choosing one of them
library ieee; use ieee.std_logic_1164.all;
entity gate is port (a, b : in std_logic; y : out std_logic); end;
architecture and_arch of gate is begin y <= a and b; end;
architecture xor_arch of gate is begin y <= a xor b; end;

library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  component gate port (a, b : in std_logic; y : out std_logic); end component;
  signal a, b, y : std_logic;
begin
  u1 : gate port map (a, b, y);
  process
    type pair is array (0 to 1) of std_logic;
    type pairs is array (0 to 3) of pair;
    constant inputs : pairs := (('0', '0'), ('0', '1'), ('1', '0'), ('1', '1'));
  begin
    for i in inputs'range loop
      a <= inputs(i)(0); b <= inputs(i)(1);
      wait for 10 ns;
      report std_logic'image(a) & " " & std_logic'image(b) & " -> " & std_logic'image(y);
    end loop;
    wait;
  end process;
end;

configuration cfg_tb of tb is
  for sim
    for u1 : gate use entity work.gate(xor_arch); end for;
  end for;
end configuration;
