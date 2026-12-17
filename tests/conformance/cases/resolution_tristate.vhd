-- @top tb
-- @why several drivers on resolved std_logic: a tri-state bus with Z, conflicts that resolve to X, weak values (L/H)
library ieee; use ieee.std_logic_1164.all;
entity tb is end;
architecture sim of tb is
  signal bus_line : std_logic_vector(3 downto 0);
  signal en_a, en_b : std_logic := '0';
  signal a, b : std_logic_vector(3 downto 0);
  signal pull : std_logic;
begin
  bus_line <= a when en_a = '1' else (others => 'Z');
  bus_line <= b when en_b = '1' else (others => 'Z');
  pull <= 'H';
  pull <= '0' when en_a = '1' and en_b = '1' else 'Z';
  process begin
    a <= "1100"; b <= "1010";
    wait for 10 ns; report "none: " & to_string(bus_line) & " pull " & std_logic'image(pull);
    en_a <= '1'; wait for 10 ns; report "a: " & to_string(bus_line);
    en_a <= '0'; en_b <= '1'; wait for 10 ns; report "b: " & to_string(bus_line);
    en_a <= '1'; wait for 10 ns; report "both: " & to_string(bus_line) & " pull " & std_logic'image(pull);
    report "to_x01(pull) = " & std_logic'image(to_x01(pull));
    wait;
  end process;
end;
