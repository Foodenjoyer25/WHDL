-- @top tb
-- @stop 2 ms
-- @expect stopped
-- @why a free-running 100 MHz clock, a 16-bit counter and an LFSR for 2 ms (400,000 clock edges): the interpreter's speed
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal clk : std_logic := '0';
  signal cnt : unsigned(15 downto 0) := (others => '0');
  signal lfsr : std_logic_vector(15 downto 0) := x"ACE1";
begin
  clk <= not clk after 5 ns;
  process (clk) begin
    if rising_edge(clk) then
      cnt <= cnt + 1;
      lfsr <= lfsr(14 downto 0) & (lfsr(15) xor lfsr(13) xor lfsr(12) xor lfsr(10));
      if cnt = x"FFFF" then report "wrap, lfsr = " & to_hstring(lfsr); end if;
    end if;
  end process;
end;
