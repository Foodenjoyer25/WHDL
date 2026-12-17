-- @top tb
-- @stop 400 ns
-- @expect stopped
-- @why Mealy outputs, a timer in the state machine, a free-running clock cut by the stop time
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity traffic is
  port (clk, rst, car : in std_logic; green_main, green_side : out std_logic);
end;
architecture rtl of traffic is
  type state_t is (main_go, main_wait, side_go);
  signal state : state_t := main_go;
  signal timer : unsigned(2 downto 0) := (others => '0');
begin
  process (clk) begin
    if rising_edge(clk) then
      if rst = '1' then state <= main_go; timer <= (others => '0');
      else
        timer <= timer + 1;
        case state is
          when main_go => if car = '1' then state <= main_wait; timer <= (others => '0'); end if;
          when main_wait => if timer = 2 then state <= side_go; timer <= (others => '0'); end if;
          when side_go => if timer = 4 or car = '0' then state <= main_go; end if;
        end case;
      end if;
    end if;
  end process;
  green_main <= '1' when state /= side_go and not (state = main_wait and car = '1' and timer = 2) else '0';
  green_side <= '1' when state = side_go else '0';
end;

library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal rst, car, gm, gs : std_logic;
begin
  clk <= not clk after 5 ns;
  dut : entity work.traffic port map (clk, rst, car, gm, gs);
  rst <= '1', '0' after 12 ns;
  car <= '0', '1' after 40 ns, '0' after 150 ns, '1' after 250 ns;
  process (gs) begin
    if gs'event then report "side road " & std_logic'image(gs); end if;
  end process;
end;
