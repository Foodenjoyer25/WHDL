-- @top tb
-- @why std.env.stop ends a run whose clock would otherwise never stop; status finished
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal ticks : natural := 0;
begin
  clk <= not clk after 5 ns;
  process (clk) begin
    if rising_edge(clk) then ticks <= ticks + 1; end if;
  end process;
  process begin
    wait until ticks = 10;
    report "ten ticks at " & time'image(now);
    std.env.stop;
    wait;
  end process;
end;
