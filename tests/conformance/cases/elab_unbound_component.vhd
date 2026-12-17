-- @top tb
-- @why a component with no entity to bind to is left open (VHDL allows it): analysis and elaboration succeed, the
-- @why outputs stay 'U', and both simulators warn
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  component adder is port (a, b : in std_logic; s : out std_logic); end component;
  signal a, b, s : std_logic;
begin
  u : adder port map (a, b, s);
  process begin
    a <= '1'; b <= '0';
    wait for 1 ns;
    report "s = " & std_logic'image(s);
    wait;
  end process;
end;
