-- @top tb
-- @why clocked process with synchronous reset and enable; the clock stops, so the run ends with no events left
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity counter is
  port (clk, rst, en : in std_logic; q : out unsigned(3 downto 0); wrap : out std_logic);
end;
architecture rtl of counter is
  signal cnt : unsigned(3 downto 0);
begin
  process (clk) begin
    if rising_edge(clk) then
      if rst = '1' then cnt <= (others => '0');
      elsif en = '1' then cnt <= cnt + 1;
      end if;
    end if;
  end process;
  q <= cnt;
  wrap <= '1' when cnt = 15 else '0';
end;

library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal rst, en, wrap : std_logic;
  signal q : unsigned(3 downto 0);
  signal running : boolean := true;
begin
  clk <= not clk after 5 ns when running;
  dut : entity work.counter port map (clk, rst, en, q, wrap);
  process begin
    rst <= '1'; en <= '0';
    wait until rising_edge(clk); wait until rising_edge(clk);
    rst <= '0'; en <= '1';
    for i in 1 to 20 loop wait until rising_edge(clk); end loop;
    en <= '0';
    for i in 1 to 3 loop wait until rising_edge(clk); end loop;
    report "q = " & integer'image(to_integer(q));
    running <= false;
    wait;
  end process;
  process (wrap) begin
    if wrap = '1' then report "wrap at " & time'image(now); end if;
  end process;
end;
