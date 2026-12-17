-- @top tb
-- @generics WIDTH=6
-- @why top-level generic set from the command line, a generic shift register with parallel load, slices and concatenation
library ieee; use ieee.std_logic_1164.all;
entity shreg is
  generic (W : positive);
  port (clk, load, dir : in std_logic; d : in std_logic_vector(W - 1 downto 0); sin : in std_logic;
        q : out std_logic_vector(W - 1 downto 0));
end;
architecture rtl of shreg is
  signal r : std_logic_vector(W - 1 downto 0) := (others => '0');
begin
  process (clk) begin
    if rising_edge(clk) then
      if load = '1' then r <= d;
      elsif dir = '0' then r <= r(W - 2 downto 0) & sin;
      else r <= sin & r(W - 1 downto 1);
      end if;
    end if;
  end process;
  q <= r;
end;

library ieee; use ieee.std_logic_1164.all;
entity tb is generic (WIDTH : positive := 4); end;
architecture sim of tb is
  signal clk, load, dir, sin : std_logic := '0';
  signal d, q : std_logic_vector(WIDTH - 1 downto 0);
begin
  dut : entity work.shreg generic map (WIDTH) port map (clk, load, dir, d, sin, q);
  process
    procedure tick is begin clk <= '1'; wait for 5 ns; clk <= '0'; wait for 5 ns; end procedure;
  begin
    d <= (0 => '1', others => '0'); load <= '1'; tick; load <= '0';
    for i in 1 to WIDTH loop tick; report "left " & integer'image(i) & ": " & to_string(q); end loop;
    sin <= '1'; dir <= '1';
    for i in 1 to 3 loop tick; end loop;
    report "right: " & to_string(q) & " width " & integer'image(q'length);
    wait;
  end process;
end;
