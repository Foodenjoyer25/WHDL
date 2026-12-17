-- @top tb
-- @why the Synopsys packages std_logic_unsigned and std_logic_arith that old course material still uses (GHDL: -fsynopsys)
library ieee; use ieee.std_logic_1164.all; use ieee.std_logic_unsigned.all; use ieee.std_logic_arith.all;
entity tb is end;
architecture sim of tb is
  signal cnt : std_logic_vector(3 downto 0) := "1101";
  signal clk : std_logic := '0';
begin
  process begin
    for i in 1 to 6 loop
      clk <= '1'; wait for 5 ns; clk <= '0'; wait for 5 ns;
      cnt <= cnt + 1;
    end loop;
    wait for 1 ns;
    report "cnt = " & integer'image(conv_integer(cnt));
    report "conv_std_logic_vector(10, 6) = " & integer'image(conv_integer(conv_std_logic_vector(10, 6)));
    report "cnt > 2: " & boolean'image(cnt > 2);
    wait;
  end process;
end;
