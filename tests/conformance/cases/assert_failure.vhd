-- @top tb
-- @expect failure
-- @why an assertion of severity failure in a clocked testbench stops the simulation at that time
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal count : unsigned(7 downto 0) := (others => '0');
begin
  clk <= not clk after 5 ns;
  count <= count + 1 when rising_edge(clk);
  process (clk) begin
    if rising_edge(clk) then
      assert count /= 6 report "count reached " & to_string(count) severity failure;
    end if;
  end process;
end;
