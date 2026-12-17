-- @top tb
-- @why enumerated-state Moore machine (detects 1011, overlapping), two-process style, testbench from a bit string
library ieee; use ieee.std_logic_1164.all;
entity detector is port (clk, rst, x : in std_logic; found : out std_logic); end;
architecture fsm of detector is
  type state_t is (s0, s1, s10, s101, s1011);
  signal state, next_state : state_t;
begin
  process (clk) begin
    if rising_edge(clk) then
      if rst = '1' then state <= s0; else state <= next_state; end if;
    end if;
  end process;
  process (state, x) begin
    case state is
      when s0 => if x = '1' then next_state <= s1; else next_state <= s0; end if;
      when s1 => if x = '0' then next_state <= s10; else next_state <= s1; end if;
      when s10 => if x = '1' then next_state <= s101; else next_state <= s0; end if;
      when s101 => if x = '1' then next_state <= s1011; else next_state <= s10; end if;
      when s1011 => if x = '1' then next_state <= s1; else next_state <= s10; end if;
    end case;
  end process;
  found <= '1' when state = s1011 else '0';
end;

library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal clk, rst, x, found : std_logic := '0';
  constant pattern : string := "0101101101100101111011";
  signal done : boolean := false;
begin
  clk <= not clk after 5 ns when not done;
  dut : entity work.detector port map (clk, rst, x, found);
  process
    variable count : natural := 0;
  begin
    rst <= '1'; wait until falling_edge(clk); rst <= '0';
    for i in pattern'range loop
      x <= '1' when pattern(i) = '1' else '0';
      wait until falling_edge(clk);
      if found = '1' then count := count + 1; report "found at bit " & integer'image(i); end if;
    end loop;
    report integer'image(count) & " matches";
    done <= true;
    wait;
  end process;
end;
